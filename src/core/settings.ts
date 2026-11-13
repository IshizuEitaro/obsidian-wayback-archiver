export const FAILED_ARCHIVE_STAGE_VALUES = [
	"wayback-initiation-failed",
	"wayback-job-error",
	"wayback-timeout",
	"fallback-not-found",
	"fallback-provider-error",
	"archive-today-autosave-failed",
	"archive-today-autosave-timeout",
	"archive-today-pending-timeout",
] as const;

export type FailedArchiveStage = (typeof FAILED_ARCHIVE_STAGE_VALUES)[number];

export const ARCHIVE_PROVIDER_ID_VALUES = ["archiveToday", "megalodon"] as const;

export type ArchiveProviderId = (typeof ARCHIVE_PROVIDER_ID_VALUES)[number];

export type ArchiveServiceId = "wayback" | ArchiveProviderId;

export type ArchiveLinkMode = "append" | "replace";

export interface ArchivePolicyRule {
	/**
	 * A case-insensitive regular expression pattern to match the target URL.
	 * If the pattern is an invalid regular expression, matches by simple substring inclusion.
	 * Example: "^https://x\\.com/" or "wikipedia.org"
	 */
	pattern: string;
	providers: ArchiveServiceId[];
	archiveTodayExperimentalSubmit?: boolean;
}

export interface WaybackArchiverSettings {
	dateFormat: string;
	archiveLinkMode: ArchiveLinkMode;
	/**
	 * Template for the appended archive link text.
	 * Placeholders:
	 * - `{date}`: replaced with the formatted archive date.
	 * - `{provider}`: replaced with the name of the archive provider (e.g., "Wayback Machine", "archive.today", "Web Gyotaku").
	 * Default: "(Archived on {date})"
	 */
	archiveLinkText: string;
	ignorePatterns: string[];
	ignoredDomains: string[];
	archiveBareUrls: boolean;
	archiveProperties: boolean;
	substitutionRules: { find: string; replace: string; regex: boolean }[];
	apiDelay: number;
	maxRetries: number;
	archiveFreshnessDays: number;
	fallbackToLatestSnapshot: boolean;
	maxFreshCaptureWaitSeconds: number;
	throttleRetryDelayMs: number;
	maxThrottleRetries: number;
	pathPatterns: string[];
	urlPatterns: string[];
	wordPatterns: string[];
	// SPN2 API options
	captureScreenshot: boolean;
	captureAll: boolean;
	jsBehaviorTimeout: number;
	forceGet: boolean;
	captureOutlinks: boolean;
	//
	autoClearFailedLogs: boolean;
	archiveTodayExperimentalSubmit: boolean;
	archiveTodaySubmitDelayMs: number;
	archiveTodayPendingPollIntervalMs: number;
	archiveTodayPendingPollBatchSize: number;
	archiveTodayPendingMaxWaitMs: number;
	archiveTodayMaxPendingCount: number;
	manualSaveBatchSize: number;
	defaultArchiveProviders: ArchiveServiceId[];
	archivePolicies: ArchivePolicyRule[];
}

export const DEFAULT_SETTINGS: WaybackArchiverSettings = {
	dateFormat: "yyyy-MM-dd",
	archiveLinkMode: "append",
	archiveLinkText: "(Archived on {date})",
	ignorePatterns: [
		"web.archive.org/",
		"archive.md/",
		"archive.today/",
		"archive.ph/",
		"archive.is/",
		"megalodon.jp/",
	],
	ignoredDomains: [],
	archiveBareUrls: true,
	archiveProperties: false,
	substitutionRules: [],
	apiDelay: 2000, // Default 2 seconds delay
	maxRetries: 3,
	archiveFreshnessDays: 0, // 0 means always archive if not present
	fallbackToLatestSnapshot: true,
	maxFreshCaptureWaitSeconds: 120,
	throttleRetryDelayMs: 30_000,
	maxThrottleRetries: 3,
	pathPatterns: [],
	urlPatterns: [],
	wordPatterns: [],
	// SPN2 API options defaults
	captureScreenshot: false,
	captureAll: false,
	jsBehaviorTimeout: 0,
	forceGet: false,
	captureOutlinks: false,
	//
	autoClearFailedLogs: false,
	archiveTodayExperimentalSubmit: false,
	archiveTodaySubmitDelayMs: 5000,
	archiveTodayPendingPollIntervalMs: 60000,
	archiveTodayPendingPollBatchSize: 3,
	archiveTodayPendingMaxWaitMs: 600000,
	archiveTodayMaxPendingCount: 30,
	manualSaveBatchSize: 5,
	defaultArchiveProviders: ["wayback"],
	archivePolicies: [],
};

function cloneSettingsValue<T>(value: T): T {
	if (typeof structuredClone === "function") return structuredClone(value);
	return JSON.parse(JSON.stringify(value)) as T;
}

export function normalizeProfileSettings(
	profile: Partial<WaybackArchiverSettings> | undefined,
): WaybackArchiverSettings {
	const clampInteger = (value: unknown, min: number, max: number, fallback: number): number => {
		if (typeof value !== "number" || !Number.isInteger(value)) return fallback;
		return Math.min(max, Math.max(min, value));
	};
	const merged = {
		...cloneSettingsValue(DEFAULT_SETTINGS),
		...cloneSettingsValue(profile ?? {}),
	};
	return {
		...merged,
		archiveLinkMode: profile?.archiveLinkMode === "replace" ? "replace" : "append",
		archiveProperties: profile?.archiveProperties === true,
		ignorePatterns: [...(profile?.ignorePatterns ?? DEFAULT_SETTINGS.ignorePatterns)],
		ignoredDomains: [...(profile?.ignoredDomains ?? [])],
		apiDelay:
			typeof profile?.apiDelay === "number" &&
			Number.isInteger(profile.apiDelay) &&
			profile.apiDelay >= 500 &&
			profile.apiDelay <= 10_000
				? profile.apiDelay
				: DEFAULT_SETTINGS.apiDelay,
		maxRetries: clampInteger(profile?.maxRetries, 1, 10, DEFAULT_SETTINGS.maxRetries),
		archiveFreshnessDays: clampInteger(
			profile?.archiveFreshnessDays,
			0,
			36_500,
			DEFAULT_SETTINGS.archiveFreshnessDays,
		),
		maxFreshCaptureWaitSeconds: clampInteger(
			profile?.maxFreshCaptureWaitSeconds,
			1,
			86_400,
			DEFAULT_SETTINGS.maxFreshCaptureWaitSeconds,
		),
		throttleRetryDelayMs: clampInteger(
			profile?.throttleRetryDelayMs,
			0,
			86_400_000,
			DEFAULT_SETTINGS.throttleRetryDelayMs,
		),
		maxThrottleRetries: clampInteger(
			profile?.maxThrottleRetries,
			0,
			100,
			DEFAULT_SETTINGS.maxThrottleRetries,
		),
		archiveTodaySubmitDelayMs: clampInteger(
			profile?.archiveTodaySubmitDelayMs,
			1_000,
			10_000,
			DEFAULT_SETTINGS.archiveTodaySubmitDelayMs,
		),
		archiveTodayPendingPollIntervalMs: clampInteger(
			profile?.archiveTodayPendingPollIntervalMs,
			15_000,
			300_000,
			DEFAULT_SETTINGS.archiveTodayPendingPollIntervalMs,
		),
		archiveTodayPendingPollBatchSize: clampInteger(
			profile?.archiveTodayPendingPollBatchSize,
			1,
			10,
			DEFAULT_SETTINGS.archiveTodayPendingPollBatchSize,
		),
		archiveTodayMaxPendingCount: clampInteger(
			profile?.archiveTodayMaxPendingCount,
			1,
			100,
			DEFAULT_SETTINGS.archiveTodayMaxPendingCount,
		),
		archiveTodayPendingMaxWaitMs: clampInteger(
			profile?.archiveTodayPendingMaxWaitMs,
			60_000,
			1_200_000,
			DEFAULT_SETTINGS.archiveTodayPendingMaxWaitMs,
		),
		manualSaveBatchSize: clampInteger(
			profile?.manualSaveBatchSize,
			1,
			5,
			DEFAULT_SETTINGS.manualSaveBatchSize,
		),
		jsBehaviorTimeout: Math.max(0, Number(profile?.jsBehaviorTimeout) || 0),
	};
}

export const getFreshnessThresholdMs = (settings: WaybackArchiverSettings) =>
	settings.archiveFreshnessDays * 24 * 60 * 60 * 1000; // Convert days to ms

export interface FailedArchiveEntry {
	property?: string;
	url: string;
	targetUrl?: string;
	filePath: string;
	timestamp: number;
	error: string;
	retryCount: number;
	stage?: FailedArchiveStage;
	manualProviderIds?: ArchiveProviderId[];
	manualOpenedAt?: number;
	manualOpenCount?: number;
}

export interface PendingArchiveEntry {
	id: string;
	providerId: "archiveToday";
	url: string;
	targetUrl: string;
	filePath: string;
	approximateIndex?: number;
	property?: string;
	createdAt: number;
	lastCheckedAt?: number;
	checkCount: number;
	maxWaitMs: number;
	status: "submitted";
}

export interface CredentialStorageData {
	spnCredentialStorageMode?: "secretStorage" | "plaintext";
	spnAccessKeySecretName?: string;
	spnSecretKeySecretName?: string;
	spnAccessKey?: string;
	spnSecretKey?: string;
}

export interface WaybackArchiverData extends CredentialStorageData {
	activeProfileId: string;
	profiles: Record<string, WaybackArchiverSettings>;
	failedArchives?: FailedArchiveEntry[];
	pendingArchives?: PendingArchiveEntry[];
}

export const SPN_ACCESS_KEY_SECRET_ID = "wayback-archiver-spn-access-key";
export const SPN_SECRET_KEY_SECRET_ID = "wayback-archiver-spn-secret-key";

export interface SecretStorageLike {
	getSecret?(name: string): string | null | undefined;
	setSecret?(name: string, value: string): void;
}

export function getSecretStorage(app: unknown): SecretStorageLike | undefined {
	if (!app || typeof app !== "object" || !("secretStorage" in app)) return undefined;
	const storage = app.secretStorage;
	return storage && typeof storage === "object" ? storage : undefined;
}

/**
 * Safely resolves SPN credentials using Obsidian SecretStorage if available and configured,
 * falling back to legacy plaintext fields in data.json.
 */
export function getSpnCredentials(
	app: unknown,
	data: CredentialStorageData,
): { spnAccessKey: string; spnSecretKey: string } {
	let spnAccessKey = "";
	let spnSecretKey = "";

	if (data.spnCredentialStorageMode === "plaintext") {
		return {
			spnAccessKey: data.spnAccessKey || "",
			spnSecretKey: data.spnSecretKey || "",
		};
	}

	const secretStorage = getSecretStorage(app);
	if (typeof secretStorage?.getSecret === "function") {
		if (data.spnAccessKeySecretName) {
			const secretVal = secretStorage.getSecret(data.spnAccessKeySecretName);
			if (secretVal) {
				spnAccessKey = secretVal;
			}
		}
		if (data.spnSecretKeySecretName) {
			const secretVal = secretStorage.getSecret(data.spnSecretKeySecretName);
			if (secretVal) {
				spnSecretKey = secretVal;
			}
		}
	}

	if (!spnAccessKey) {
		spnAccessKey = data.spnAccessKey || "";
	}
	if (!spnSecretKey) {
		spnSecretKey = data.spnSecretKey || "";
	}

	return { spnAccessKey, spnSecretKey };
}

/**
 * Automatically imports legacy plaintext credentials from data.json into Obsidian SecretStorage.
 * Crucially, leaves legacy plaintext credentials in data.json so other synced devices can also auto-import.
 */
export async function migrateSecretStorage(
	app: unknown,
	data: CredentialStorageData,
): Promise<boolean> {
	const secretStorage = getSecretStorage(app);
	const hasSecretStorage = typeof secretStorage?.setSecret === "function";

	let modified = false;

	if (!data.spnCredentialStorageMode) {
		data.spnCredentialStorageMode = hasSecretStorage ? "secretStorage" : "plaintext";
		modified = true;
	}

	if (!hasSecretStorage) {
		return modified;
	}

	if (data.spnCredentialStorageMode === "secretStorage") {
		if (!data.spnAccessKeySecretName && data.spnAccessKey) {
			const name = SPN_ACCESS_KEY_SECRET_ID;
			secretStorage?.setSecret?.(name, data.spnAccessKey);
			data.spnAccessKeySecretName = name;
			modified = true;
		}

		if (!data.spnSecretKeySecretName && data.spnSecretKey) {
			const name = SPN_SECRET_KEY_SECRET_ID;
			secretStorage?.setSecret?.(name, data.spnSecretKey);
			data.spnSecretKeySecretName = name;
			modified = true;
		}
	}

	return modified;
}

/**
 * Explicitly removes legacy plaintext credentials from data.json (e.g. when user clicks purge button in settings UI).
 */
export function purgePlaintextCredentials(data: CredentialStorageData): boolean {
	let purged = false;
	if (data.spnAccessKey !== undefined) {
		delete data.spnAccessKey;
		purged = true;
	}
	if (data.spnSecretKey !== undefined) {
		delete data.spnSecretKey;
		purged = true;
	}
	return purged;
}

/**
 * The time window (in milliseconds) within which duplicate failures for the same URL, file,
 * and stage are coalesced into a single entry to prevent log bloat. (Default: 5 minutes)
 */
export const FAILED_ARCHIVE_DUPLICATE_WINDOW_MS = 5 * 60 * 1000;

/**
 * Duplicate failures are coalesced as a UI/log-bloat control, not as an audit log.
 * The merged entry represents the latest duplicate failure while preserving
 * manual recovery metadata that may have been added by the user.
 */
function mergeDuplicateFailedArchiveEntry(
	existing: FailedArchiveEntry,
	entry: FailedArchiveEntry,
): FailedArchiveEntry {
	const manualProviderIds = Array.from(
		new Set([...(existing.manualProviderIds ?? []), ...(entry.manualProviderIds ?? [])]),
	);

	const manualOpenedAt =
		existing.manualOpenedAt === undefined && entry.manualOpenedAt === undefined
			? undefined
			: Math.max(existing.manualOpenedAt ?? 0, entry.manualOpenedAt ?? 0);

	const manualOpenCount =
		existing.manualOpenCount === undefined && entry.manualOpenCount === undefined
			? undefined
			: Math.max(existing.manualOpenCount ?? 0, entry.manualOpenCount ?? 0);

	return {
		...existing,

		// Keep duplicate identity fields stable.
		url: existing.url,
		filePath: existing.filePath,
		stage: existing.stage,
		targetUrl: existing.targetUrl,

		// Coalesced entries represent the latest duplicate failure, not a full audit history.
		timestamp: entry.timestamp,
		error: entry.error,
		retryCount: entry.retryCount,

		// Preserve manual-recovery metadata instead of losing it on duplicate failures.
		manualProviderIds: manualProviderIds.length ? manualProviderIds : undefined,
		manualOpenedAt,
		manualOpenCount,
	};
}

/**
 * Appends a failed archive entry to a list of entries, coalescing duplicates within a specified time window.
 * This is a pure function used uniformly across all failed log pathways.
 */
export function appendFailedArchiveEntry(
	entries: FailedArchiveEntry[] | null | undefined,
	entry: FailedArchiveEntry,
	windowMs: number = FAILED_ARCHIVE_DUPLICATE_WINDOW_MS,
): FailedArchiveEntry[] {
	const safeEntries = entries || [];
	const duplicateIndex = safeEntries.findIndex(
		(existing) =>
			existing.url === entry.url &&
			existing.filePath === entry.filePath &&
			existing.property === entry.property &&
			existing.stage === entry.stage &&
			(existing.targetUrl ?? "") === (entry.targetUrl ?? "") &&
			entry.timestamp >= existing.timestamp &&
			entry.timestamp - existing.timestamp <= windowMs,
	);
	if (duplicateIndex !== -1) {
		const updated = [...safeEntries];
		updated[duplicateIndex] = mergeDuplicateFailedArchiveEntry(updated[duplicateIndex], entry);
		return updated;
	}
	return [...safeEntries, entry];
}
