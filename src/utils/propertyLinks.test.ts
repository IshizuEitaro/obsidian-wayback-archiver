import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { collectPropertyLinks, matchBodyLinks, writePropertySnapshot } from "./propertyLinks";

const a = "https://example.org/Video?q=1";
const b = "https://example.org/supplement?q=2";
const snapshot = (url: string, time = "20261113010000") =>
	"https://web.archive.org/web/" + time + "/" + url;
const note = (yaml: string, body = "") => "---\n" + yaml + "\n---\n" + body;
const properties = (content: string) => parse(content.split("\n---")[0].slice(4));
const write = (content: string, property: string, url: string, saved = snapshot(url)) =>
	writePropertySnapshot(content, { property, url }, saved, url);

describe("Properties links", () => {
	it("finds plain and Markdown URLs by their YAML key, independently from body links", () => {
		const content = note(
			`url: ${a}\n"資料 URL": ["[Video](${a})", '${b}']\nnotes: >-\n  see [Appendix](${b})\n# ${b}\narchive_url: ${snapshot(a)}`,
			`[Body](${b})`,
		);
		expect(collectPropertyLinks(content).map(({ property, url }) => [property, url])).toEqual([
			["url", a],
			["資料 URL", a],
			["資料 URL", b],
			["notes", b],
		]);
		expect(matchBodyLinks(content).map((link) => link[0])).toEqual([`[Body](${b})`]);
	});

	it("writes independent scalar and list properties without reformatting source properties or body", () => {
		const yaml = `url: ${a} # original\n"資料 URL": ['[Video](${a})', ${b}]\ncreated: 2026-11-13`;
		const original = note(yaml, "# Body");
		const first = write(write(original, "url", a), "資料 URL", a);
		expect(properties(first)).toMatchObject({
			url: a,
			archive_url: snapshot(a),
			"資料 URL": [`[Video](${a})`, b],
			"archive_資料 URL": [snapshot(a)],
		});
		const second = write(first, "資料 URL", b);
		expect(properties(second)["archive_資料 URL"]).toEqual([snapshot(a), snapshot(b)]);
		expect(second).toContain(yaml);
		expect(second.endsWith("---\n# Body")).toBe(true);
		expect(write(second, "資料 URL", a)).toBe(second);
	});

	it("keeps snapshots paired with their source through reorder and partial capture", () => {
		const original = note(`links: "${b} [Video](${a})"\narchive_links: ${snapshot(a)}`);
		const added = write(original, "links", b);
		const refreshed = write(added, "links", a, snapshot(a, "20261114010000"));
		expect(properties(refreshed).archive_links).toEqual([
			snapshot(a, "20261114010000"),
			snapshot(b),
		]);
		expect(write(refreshed, "links", a)).toBe(refreshed);
		expect(write(refreshed, "links", a.toLowerCase())).toBe(refreshed);
		expect(write(note(`links: ${b}`), "links", a)).toBe(note(`links: ${b}`));
	});

	it("handles existing block/flow lists, empty destinations and CRLF without losing comments", () => {
		for (const yaml of [
			`links: [${a}, ${b}]\narchive_links: [${snapshot(a)}, # keep me\n  ]`,
			`links: [${a}, ${b}]\narchive_links:\n  - ${snapshot(a)} # keep me`,
			`links: [${a}, ${b}]\narchive_links: # keep me`,
			`links: [${a}, ${b}]\narchive_links: [] # keep me`,
		]) {
			const content = note(yaml + "\nother: untouched").replaceAll("\n", "\r\n");
			const result = write(content, "links", b);
			expect(result).toContain("# keep me");
			expect(result).toContain("other: untouched\r\n");
			expect(result.replaceAll("\r\n", "")).not.toContain("\n");
			const archives = properties(result.replaceAll("\r\n", "\n")).archive_links;
			expect(archives).toContain(snapshot(b));
			if (yaml.includes(snapshot(a))) expect(archives).toContain(snapshot(a));
		}
	});

	it("preserves collisions and malformed YAML and does not parse nested custom values", () => {
		for (const yaml of [
			`url: ${a}\narchive_url: My private note`,
			`url: ${a}\narchive_url: {manual: true}`,
			`url: ${a}\nurl: ${b}`,
			`outer: {url: ${a}}`,
		]) {
			const content = note(yaml);
			expect(write(content, "url", a)).toBe(content);
			expect(matchBodyLinks(content)).toEqual([]);
		}
		const flow = note(`{url: "${a}"}`);
		expect(properties(write(flow, "url", a)).archive_url).toBe(snapshot(a));
	});
});
