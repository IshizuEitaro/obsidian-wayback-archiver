import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import {
	extractArchiveTimestamp,
	getUrlFromMatch,
	LINK_REGEX,
	normalizeArchiveUrl,
} from "./LinkUtils";

const HEADER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m;

function frontmatter(content: string) {
	const header = HEADER.exec(content);
	if (!header || header.index !== 0) return null;
	return { yaml: header[1], start: header[0].indexOf("\n") + 1, end: header[0].length };
}

export function matchBodyLinks(content: string): RegExpMatchArray[] {
	const start = frontmatter(content)?.end ?? 0;
	const pattern = new RegExp(LINK_REGEX);
	pattern.lastIndex = start;
	return Array.from(content.matchAll(pattern));
}

function propertyDocument(content: string) {
	const range = frontmatter(content);
	if (!range) return null;
	const document = parseDocument(range.yaml, { version: "1.2", stringKeys: true });
	if (document.errors.length || !isMap(document.contents)) return null;
	return { ...range, map: document.contents, eol: content.includes("\r\n") ? "\r\n" : "\n" };
}

function scalars(node: unknown) {
	return (isSeq(node) ? node.items : [node]).filter(isScalar);
}

function httpUrl(value: string): string | null {
	if (!/^https?:\/\/[^\s<>]+$/i.test(value)) return null;
	try {
		const url = new URL(value);
		return url.href;
	} catch {
		return null;
	}
}

function scalarUrls(value: string) {
	const raw = value.trim();
	const literal = httpUrl(raw);
	if (literal && !/[[\]`]/.test(raw)) return [raw];
	return Array.from(value.matchAll(LINK_REGEX)).flatMap((match) => {
		const url = getUrlFromMatch(match);
		return httpUrl(url) ? [url] : [];
	});
}

export interface PropertyLink {
	property: string;
	url: string;
	index: number;
	end: number;
	snapshots: string[];
}

export function collectPropertyLinks(content: string): PropertyLink[] {
	const doc = propertyDocument(content);
	if (!doc) return [];
	const archives = new Map<string, string[]>();
	for (const { key, value } of doc.map.items) {
		if (isScalar(key) && typeof key.value === "string" && key.value.startsWith("archive_"))
			archives.set(key.value.slice("archive_".length), snapshotValues(value));
	}
	const links: PropertyLink[] = [];
	for (const { key, value } of doc.map.items) {
		if (
			!isScalar(key) ||
			typeof key.value !== "string" ||
			!key.value ||
			/^archive_/i.test(key.value)
		)
			continue;
		const current = archives.get(key.value) ?? [];
		for (const scalar of scalars(value)) {
			if (typeof scalar.value !== "string" || !scalar.range) continue;
			const [start, end] = scalar.range;
			// Quoted escape sequences and folded values may have no verbatim URL in the source.
			const source = doc.yaml.slice(start, end);
			let cursor = 0;
			for (const url of scalarUrls(scalar.value)) {
				const offset = source.indexOf(url, cursor);
				if (offset >= 0) cursor = offset + url.length;
				links.push({
					property: key.value,
					url,
					index: doc.start + start + Math.max(offset, 0),
					end: doc.start + (offset < 0 ? end : start + offset + url.length),
					snapshots: current,
				});
			}
		}
	}
	return links;
}

function snapshotTarget(snapshot: string): string | null {
	const normalized = normalizeArchiveUrl(snapshot);
	const match = normalized.match(
		/^https?:\/\/(?:web\.archive\.org\/web\/(?:\d{8,14}(?:[a-z]+_)?|\*)|archive\.md\/\d{14}|megalodon\.jp\/\d{4}-\d{4}-\d{4}-\d{2})\/(https?:\/\/\S+)$/i,
	);
	return match ? httpUrl(match[1]) : null;
}

export function isPropertySnapshotFor(snapshot: string, url: string, targetUrl: string): boolean {
	const target = snapshotTarget(snapshot);
	return target !== null && (target === httpUrl(url) || target === httpUrl(targetUrl));
}

function snapshotValues(value: unknown): string[] {
	return scalars(value).flatMap((node) => (typeof node.value === "string" ? [node.value] : []));
}

export function propertySnapshots(content: string, property: string): string[] {
	return snapshotValues(propertyDocument(content)?.map.get(`archive_${property}`, true));
}

export function writePropertySnapshot(
	content: string,
	link: Pick<PropertyLink, "property" | "url">,
	snapshot: string,
	targetUrl: string,
): string {
	const doc = propertyDocument(content);
	const source = doc?.map.get(link.property, true);
	const sourceUrls = new Set(
		scalars(source).flatMap((node) =>
			typeof node.value === "string"
				? scalarUrls(node.value).filter((url) => !snapshotTarget(url))
				: [],
		),
	);
	if (!doc || !sourceUrls.has(link.url)) return content;

	const key = `archive_${link.property}`;
	const value: unknown = doc.map.get(key, true);
	const snapshotUrl = normalizeArchiveUrl(snapshot);
	if (!httpUrl(snapshotUrl)) return content;
	const replacement = JSON.stringify(snapshotUrl);
	const entries = scalars(value);
	const matching = entries.find(
		(node) =>
			typeof node.value === "string" &&
			isPropertySnapshotFor(node.value, link.url, targetUrl),
	);
	const splice = (start: number, end: number, text: string) =>
		content.slice(0, doc.start + start) + text + content.slice(doc.start + end);
	if (entries.some((node) => node.value === snapshotUrl)) return content;
	if (matching?.range) {
		const existing = extractArchiveTimestamp(String(matching.value));
		const incoming = extractArchiveTimestamp(snapshotUrl);
		if (matching.anchor || (existing && (!incoming || incoming < existing))) return content;
		const [start, end] = matching.range;
		return splice(
			start,
			end,
			replacement + (doc.yaml.slice(start, end).endsWith("\n") ? doc.eol : ""),
		);
	}
	if (!doc.map.has(key)) {
		const propertyKey = /^[\p{L}\p{N}_-]+$/u.test(key) ? key : JSON.stringify(key);
		const archiveValue =
			isSeq(source) || sourceUrls.size > 1 ? `[${replacement}]` : replacement;
		if (doc.map.flow && doc.map.range) {
			const offset = doc.map.range[0] + 1;
			return splice(offset, offset, `${propertyKey}: ${archiveValue}, `);
		}
		return splice(
			doc.yaml.length,
			doc.yaml.length,
			`${propertyKey}: ${archiveValue}${doc.eol}`,
		);
	}
	const node = value;
	if (isScalar(node) && node.range && !node.anchor) {
		const [start, end] = node.range;
		if (node.value === null || node.value === "") {
			const separator = doc.yaml[start - 1] === ":" ? " " : "";
			const after = doc.yaml[end] === "#" ? " " : "";
			const archiveValue =
				isSeq(source) || sourceUrls.size > 1 ? `[${replacement}]` : replacement;
			return splice(start, end, separator + archiveValue + after);
		}
		if (typeof node.value !== "string" || !snapshotTarget(node.value)) return content;
		const suffix = doc.yaml.slice(start, end).endsWith("\n") ? doc.eol : "";
		return splice(start, end, `[${JSON.stringify(node.value)}, ${replacement}]${suffix}`);
	}
	if (
		!isSeq(node) ||
		!node.range ||
		node.anchor ||
		entries.length !== node.items.length ||
		entries.some((entry) => typeof entry.value !== "string" || !snapshotTarget(entry.value))
	)
		return content;
	const [start, end] = node.range;
	if (node.flow) {
		const close = doc.yaml.lastIndexOf("]", end - 1);
		if (close < start) return content;
		const last = entries.at(-1);
		if (!last?.range) return splice(close, close, replacement);
		// Keep any trailing comma and the final item’s comment.
		return splice(last.range[1], last.range[1], ", " + replacement);
	}
	const indent = doc.yaml.slice(doc.yaml.lastIndexOf("\n", start - 1) + 1, start);
	const separator = doc.yaml[end - 1] === "\n" ? "" : doc.eol;
	return splice(end, end, `${separator}${indent}- ${replacement}${doc.eol}`);
}
