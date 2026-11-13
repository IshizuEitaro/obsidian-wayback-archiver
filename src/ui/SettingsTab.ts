import {
	App,
	ButtonComponent,
	PluginSettingTab,
	Notice,
	Setting,
	SettingDefinitionItem,
} from "obsidian";
import { ConfirmationModal, ProfileNameModal } from "./modals";
import { runAsyncAction } from "../utils/async";
import { parseIgnoredDomains } from "../utils/LinkUtils";
import {
	DeclarativeSettingKey,
	getDeclarativeSettingValue,
	setDeclarativeSettingValue,
} from "./settings/bindings";
import { buildSettingDefinitions, isArchiveLinkFormattingVisible } from "./settings/definitions";
import { renderLegacySettings } from "./settings/legacyRenderer";
import { WaybackArchiverPlugin } from "../main";
import {
	ArchivePolicyRule,
	ArchiveServiceId,
	DEFAULT_SETTINGS,
	getSecretStorage,
	purgePlaintextCredentials,
	SPN_ACCESS_KEY_SECRET_ID,
	SPN_SECRET_KEY_SECRET_ID,
} from "../core/settings";
import {
	getDeclarativeSettingsHost,
	getSecretSelectorConstructor,
	markButtonDestructive,
	preserveLegacySliderValue,
} from "./settings/obsidianCompat";

export function supportsDeclarativeSettings(tab: PluginSettingTab): boolean {
	return getDeclarativeSettingsHost(tab) !== undefined;
}

class WaybackArchiverSettingTab extends PluginSettingTab {
	plugin: WaybackArchiverPlugin;

	constructor(app: App, plugin: WaybackArchiverPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	refreshSettingsUi(structural: boolean): void {
		const declarativeTab = getDeclarativeSettingsHost(this);
		if (declarativeTab) {
			if (structural || !declarativeTab.refreshDomState) declarativeTab.update();
			else declarativeTab.refreshDomState();
			return;
		}
		this.display();
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return buildSettingDefinitions({
			plugin: this.plugin,
			refresh: (structural) => this.refreshSettingsUi(structural),
			createProfile: () => this.handleCreateProfileClick(),
			renameProfile: () => this.handleRenameProfileClick(),
			deleteProfile: () => this.handleDeleteProfileClick(),
		});
	}

	getControlValue(key: string): unknown {
		return getDeclarativeSettingValue(this.plugin, key as DeclarativeSettingKey);
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const effect = await setDeclarativeSettingValue(
			this.plugin,
			key as DeclarativeSettingKey,
			value,
		);
		if (effect === "structure") this.refreshSettingsUi(true);
		if (effect === "visibility") this.refreshSettingsUi(false);
	}

	display(): void {
		renderLegacySettings(this, this.containerEl);
	}

	renderLegacySettingsInto(containerEl: HTMLElement): void {
		containerEl.empty();

		new Setting(containerEl).setName("Archive.org API keys (global)").setHeading();

		const apiDesc = containerEl.createEl("p", { cls: "wa-apiDesc" });
		apiDesc.appendText("This is used globally across all profiles. ");
		apiDesc.createEl("a", {
			text: "You can generate your API keys here.",
			href: "https://archive.org/account/s3.php",
		});

		const SecretSelectorClass = getSecretSelectorConstructor();
		const secretStorage = getSecretStorage(this.app);
		const hasSecretStorage = Boolean(secretStorage && SecretSelectorClass);
		const currentMode =
			this.plugin.data.spnCredentialStorageMode ||
			(hasSecretStorage ? "secretStorage" : "plaintext");

		if (secretStorage && SecretSelectorClass) {
			new Setting(containerEl)
				.setName("API key storage method")
				.setDesc("Choose where your API credentials are stored.")
				.addDropdown((dropdown) => {
					dropdown
						.addOption(
							"secretStorage",
							"Obsidian SecretStorage (Secure, stored locally per device)",
						)
						.addOption(
							"plaintext",
							"data.json (Vault file, plaintext, synced across devices)",
						)
						.setValue(currentMode)
						.onChange(async (value) => {
							const newMode = value as "secretStorage" | "plaintext";
							this.plugin.data.spnCredentialStorageMode = newMode;

							if (newMode === "secretStorage") {
								if (
									this.plugin.data.spnAccessKey &&
									!this.plugin.data.spnAccessKeySecretName
								) {
									const name = SPN_ACCESS_KEY_SECRET_ID;
									secretStorage.setSecret?.(name, this.plugin.data.spnAccessKey);
									this.plugin.data.spnAccessKeySecretName = name;
								}
								if (
									this.plugin.data.spnSecretKey &&
									!this.plugin.data.spnSecretKeySecretName
								) {
									const name = SPN_SECRET_KEY_SECRET_ID;
									secretStorage.setSecret?.(name, this.plugin.data.spnSecretKey);
									this.plugin.data.spnSecretKeySecretName = name;
								}
							} else if (newMode === "plaintext") {
								if (this.plugin.data.spnAccessKeySecretName) {
									const val = secretStorage.getSecret?.(
										this.plugin.data.spnAccessKeySecretName,
									);
									if (val && !this.plugin.data.spnAccessKey) {
										this.plugin.data.spnAccessKey = val;
									}
								}
								if (this.plugin.data.spnSecretKeySecretName) {
									const val = secretStorage.getSecret?.(
										this.plugin.data.spnSecretKeySecretName,
									);
									if (val && !this.plugin.data.spnSecretKey) {
										this.plugin.data.spnSecretKey = val;
									}
								}
							}

							await this.plugin.saveSettings();
							this.refreshSettingsUi(true);
						});
				});
		}

		if (currentMode === "secretStorage" && secretStorage && SecretSelectorClass) {
			const accessKeySetting = new Setting(containerEl)
				.setName("Archive.org SPN access key")
				.setDesc(
					"Select or create a secret in SecretStorage for the SPN API v2 access key.",
				);
			const accessKeySelector = new SecretSelectorClass(this.app, accessKeySetting.controlEl)
				.setValue(this.plugin.data.spnAccessKeySecretName || "")
				.onChange(async (value: string) => {
					this.plugin.data.spnAccessKeySecretName = value.trim();
					await this.plugin.saveSettings();
				});
			accessKeySetting.components.push(accessKeySelector);

			const secretKeySetting = new Setting(containerEl)
				.setName("Archive.org SPN secret key")
				.setDesc(
					"Select or create a secret in SecretStorage for the SPN API v2 secret key.",
				);
			const secretKeySelector = new SecretSelectorClass(this.app, secretKeySetting.controlEl)
				.setValue(this.plugin.data.spnSecretKeySecretName || "")
				.onChange(async (value: string) => {
					this.plugin.data.spnSecretKeySecretName = value.trim();
					await this.plugin.saveSettings();
				});
			secretKeySetting.components.push(secretKeySelector);

			const syncNotice = containerEl.createEl("p", { cls: "setting-item-description" });
			syncNotice.setText(
				"🔒 SecretStorage stores credentials securely on this device. On other synced devices (e.g. mobile), please select or create the corresponding secret in settings.",
			);

			if (this.plugin.data.spnAccessKey || this.plugin.data.spnSecretKey) {
				const purgeCallout = containerEl.createDiv({ cls: "notice" });
				purgeCallout.createEl("strong", {
					text: "Legacy plaintext API keys detected in data.json.",
				});
				purgeCallout.createEl("p", {
					text: "Credentials have been imported to SecretStorage on this device. If you sync settings across multiple devices, wait until all devices have loaded the plugin before purging plaintext keys.",
				});

				new Setting(purgeCallout)
					.setName("Purge plaintext API keys from data.json")
					.setDesc("Removes legacy plaintext keys from data.json file.")
					.addButton((btn) => {
						markButtonDestructive(btn.setButtonText("Purge plaintext keys")).onClick(
							async () => {
								purgePlaintextCredentials(this.plugin.data);
								await this.plugin.saveSettings();
								new Notice("Legacy plaintext API keys purged from data.json.");
								this.refreshSettingsUi(true);
							},
						);
					});
			}
		} else {
			new Setting(containerEl)
				.setName("Archive.org SPN access key")
				.setDesc("Your S3-like access key for the SPN API v2 (stored in data.json).")
				.addText((text) => {
					text.setPlaceholder("Enter your access key")
						.setValue(this.plugin.data.spnAccessKey || "")
						.onChange(async (value) => {
							this.plugin.data.spnAccessKey = value.trim();
							await this.plugin.saveSettings();
						});
					text.inputEl.type = "password";
				});

			new Setting(containerEl)
				.setName("Archive.org SPN secret key")
				.setDesc("Your S3-like secret key for the SPN API v2 (stored in data.json).")
				.addText((text) => {
					text.setPlaceholder("Enter your secret key")
						.setValue(this.plugin.data.spnSecretKey || "")
						.onChange(async (value) => {
							this.plugin.data.spnSecretKey = value.trim();
							await this.plugin.saveSettings();
						});
					text.inputEl.type = "password";
				});

			const plaintextNotice = containerEl.createEl("p", { cls: "setting-item-description" });
			plaintextNotice.setText(
				"⚠️ Plaintext mode stores API keys directly in data.json. They will automatically sync across devices if you use Obsidian Sync.",
			);
		}

		new Setting(containerEl).setName("Profiles").setHeading();

		new Setting(containerEl)
			.setName("Active profile")
			.setDesc("Select the settings profile to use.")
			.addDropdown((dropdown) => {
				for (const profileId in this.plugin.data.profiles) {
					dropdown.addOption(profileId, profileId);
				}
				dropdown.setValue(this.plugin.data.activeProfileId);
				dropdown.onChange(async (value) => {
					this.plugin.data.activeProfileId = value;
					await this.plugin.saveSettings();
					this.refreshSettingsUi(true);
				});
			});

		const profileButtonContainer = containerEl.createDiv({
			cls: "wa-profileButtonContainer",
		});

		new ButtonComponent(profileButtonContainer)
			.setButtonText("Create profile")
			.onClick(async () => {
				await this.handleCreateProfileClick();
			})
			.buttonEl.classList.add("wa-profileButton");

		new ButtonComponent(profileButtonContainer)
			.setButtonText("Rename profile")
			.onClick(async () => {
				await this.handleRenameProfileClick();
			})
			.buttonEl.classList.add("wa-profileButton");

		markButtonDestructive(
			new ButtonComponent(profileButtonContainer).setButtonText("Delete profile"),
		)
			.onClick(async () => {
				await this.handleDeleteProfileClick();
			})
			.buttonEl.classList.add("wa-profileButton");

		const activeSettings = this.plugin.activeSettings;

		new Setting(containerEl).setName("Archive link format").setHeading();

		new Setting(containerEl)
			.setName("Archive link mode")
			.setDesc("Append a separate archive link or replace the original link destination.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("append", "Append")
					.addOption("replace", "Replace")
					.setValue(activeSettings.archiveLinkMode)
					.onChange(async (value) => {
						activeSettings.archiveLinkMode = value as "append" | "replace";
						await this.plugin.saveSettings();
						this.refreshSettingsUi(false);
					}),
			);

		if (isArchiveLinkFormattingVisible(activeSettings)) {
			new Setting(containerEl)
				.setName("Date format")
				.setDesc(
					"Format for the {date} placeholder in the archive link text (using date-fns format).",
				)
				.addText((text) =>
					text
						.setPlaceholder("yyyy-MM-dd")
						.setValue(activeSettings.dateFormat)
						.onChange(async (value) => {
							activeSettings.dateFormat = value || "yyyy-MM-dd";
							await this.plugin.saveSettings();
						}),
				);

			new Setting(containerEl)
				.setName("Archive link text")
				.setDesc(
					"Text used for the inserted archive link. Use {date} and/or {provider} as placeholders.",
				)
				.addText((text) =>
					text
						.setPlaceholder("(Archived on {date})")
						.setValue(activeSettings.archiveLinkText)
						.onChange(async (value) => {
							activeSettings.archiveLinkText = value || "(Archived on {date})";
							await this.plugin.saveSettings();
						}),
				);
		}

		new Setting(containerEl).setName("Filtering rules (optional)").setHeading();

		new Setting(containerEl)
			.setName("Legacy ignore URL patterns")
			.setDesc(
				"URLs matching these patterns (one per line, regex or simple text) will be ignored. Example: youtube\\.com or internal-wiki",
			)
			.addTextArea((text) =>
				text
					.setPlaceholder("example\\.com\ninternal-server")
					.setValue(activeSettings.ignorePatterns.join("\n"))
					.onChange(async (value) => {
						activeSettings.ignorePatterns = value
							.split("\n")
							.map((p) => p.trim())
							.filter((p) => p.length > 0);
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Ignored domains")
			.setDesc(
				"Skip these domains and all subdomains. Separate entries with commas or new lines.",
			)
			.addTextArea((text) =>
				text
					.setPlaceholder("example.com\nnews.example.org")
					.setValue(activeSettings.ignoredDomains.join("\n"))
					.onChange(async (value) => {
						activeSettings.ignoredDomains = parseIgnoredDomains(value);
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Archive bare URLs")
			.setDesc("Also archive pasted URLs that are not wrapped in Markdown or HTML links.")
			.addToggle((toggle) =>
				toggle.setValue(activeSettings.archiveBareUrls).onChange(async (value) => {
					activeSettings.archiveBareUrls = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Archive URLs in Properties")
			.setDesc(
				"Save snapshots from frontmatter in archive_<property name>. Accepts HTTP(S) URLs and Markdown links.",
			)
			.addToggle((toggle) =>
				toggle.setValue(activeSettings.archiveProperties).onChange(async (value) => {
					activeSettings.archiveProperties = value;
					await this.plugin.saveSettings();
				}),
			);

		containerEl.createEl("p", {
			text: "Define patterns to ONLY archive links within notes matching these criteria. If multiple filter types are used, the note/link must match ALL active filter types.",
		});

		new Setting(containerEl)
			.setName("Path patterns")
			.setDesc(
				"Only archive links in notes whose file path matches these patterns (one per line, regex or simple text). Leave empty to ignore path.",
			)
			.addTextArea((text) =>
				text
					.setPlaceholder("^Journal/.*\nProjects/MyProject/")
					.setValue(activeSettings.pathPatterns.join("\n"))
					.onChange(async (value) => {
						activeSettings.pathPatterns = value
							.split("\n")
							.map((p) => p.trim())
							.filter((p) => p.length > 0);
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("URL patterns")
			.setDesc(
				"Only archive links whose URL matches these patterns (one per line, regex or simple text). Leave empty to ignore URL.",
			)
			.addTextArea((text) =>
				text
					.setPlaceholder("^https://specific-domain\\.com/\nnews-site")
					.setValue(activeSettings.urlPatterns.join("\n"))
					.onChange(async (value) => {
						activeSettings.urlPatterns = value
							.split("\n")
							.map((p) => p.trim())
							.filter((p) => p.length > 0);
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Word/phrase patterns")
			.setDesc(
				"Only archive links in notes containing ANY of these words or phrases (one per line, simple text match). Leave empty to ignore content.",
			)
			.addTextArea((text) =>
				text
					.setPlaceholder("Project Alpha\n#research-topic")
					.setValue(activeSettings.wordPatterns.join("\n"))
					.onChange(async (value) => {
						activeSettings.wordPatterns = value
							.split("\n")
							.map((p) => p.trim())
							.filter((p) => p.length > 0);
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName("URL substitution rules").setHeading();
		containerEl.createEl("p", {
			text: "Apply find/replace rules to URLs before archiving. Useful for removing tracking parameters or normalizing links.",
		});

		const substitutionDiv = containerEl.createDiv();
		substitutionDiv.id = "wayback-substitution-rules";
		this.renderSubstitutionRules(substitutionDiv);

		new Setting(containerEl).addButton((button) =>
			button.setButtonText("Add substitution rule").onClick(async () => {
				activeSettings.substitutionRules.push({
					find: "",
					replace: "",
					regex: false,
				});
				await this.plugin.saveSettings();
				this.renderSubstitutionRules(substitutionDiv);
			}),
		);

		new Setting(containerEl).setName("Advanced").setHeading();

		new Setting(containerEl)
			.setName("API request delay (ms)")
			.setDesc("Delay between API calls (initiate, status check, next link) in milliseconds.")
			.addSlider((slider) =>
				preserveLegacySliderValue(
					slider
						.setLimits(500, 10000, 100) // Min 0.5s, Max 10s, Step 0.1s
						.setValue(activeSettings.apiDelay),
				).onChange(async (value) => {
					activeSettings.apiDelay = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Max status check retries")
			.setDesc("Maximum number of times to check the status of a pending archive job.")
			.addSlider((slider) =>
				preserveLegacySliderValue(
					slider.setLimits(1, 10, 1).setValue(activeSettings.maxRetries),
				).onChange(async (value) => {
					activeSettings.maxRetries = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Archive freshness (days)")
			.setDesc(
				"Only archive if the URL has not been archived within this many days (0 = always archive if not present). Uses SPN API `if_not_archived_within`.",
			)
			.addText((text) =>
				text
					.setPlaceholder("Enter number of days (e.g., 90)")
					.setValue(String(activeSettings.archiveFreshnessDays))
					.onChange(async (value) => {
						const numValue = parseInt(value, 10);
						activeSettings.archiveFreshnessDays =
							isNaN(numValue) || numValue < 0 ? 0 : numValue;
						await this.plugin.saveSettings();
						text.setValue(String(activeSettings.archiveFreshnessDays));
					}),
			);

		new Setting(containerEl)
			.setName("Auto clear failed logs")
			.setDesc(
				"Automatically clear failed logs after successful retries without confirmation.",
			)
			.addToggle((toggle) => {
				toggle
					.setValue(this.plugin.activeSettings.autoClearFailedLogs)
					.onChange(async (value) => {
						this.plugin.activeSettings.autoClearFailedLogs = value;
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("Maximum wait for fresh captures (seconds)")
			.addText((text) =>
				text
					.setValue(String(activeSettings.maxFreshCaptureWaitSeconds))
					.onChange(async (value) => {
						activeSettings.maxFreshCaptureWaitSeconds = Math.max(
							1,
							Number.parseInt(value, 10) || 120,
						);
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName("Throttle retry delay (ms)").addText((text) =>
			text.setValue(String(activeSettings.throttleRetryDelayMs)).onChange(async (value) => {
				activeSettings.throttleRetryDelayMs = Math.max(0, Number.parseInt(value, 10) || 0);
				await this.plugin.saveSettings();
			}),
		);

		new Setting(containerEl).setName("Maximum throttle retries").addText((text) =>
			text.setValue(String(activeSettings.maxThrottleRetries)).onChange(async (value) => {
				activeSettings.maxThrottleRetries = Math.max(0, Number.parseInt(value, 10) || 0);
				await this.plugin.saveSettings();
			}),
		);

		new Setting(containerEl).setName("Fallback archive providers").setHeading();

		new Setting(containerEl)
			.setName("Fall back to latest existing snapshot")
			.setDesc(
				"After capture failure, use the latest snapshot only when it is inside Archive freshness.",
			)
			.addToggle((toggle) =>
				toggle.setValue(activeSettings.fallbackToLatestSnapshot).onChange(async (value) => {
					activeSettings.fallbackToLatestSnapshot = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Use archive.today fallback")
			.setDesc("Resolve existing archive.today snapshots when Wayback cannot save a URL.")
			.addToggle((toggle) =>
				toggle
					.setValue(activeSettings.defaultArchiveProviders.includes("archiveToday"))
					.onChange(async (value) => {
						activeSettings.defaultArchiveProviders = value
							? Array.from(
									new Set([
										...activeSettings.defaultArchiveProviders,
										"archiveToday" as const,
									]),
								)
							: activeSettings.defaultArchiveProviders.filter(
									(p) => p !== "archiveToday",
								);
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Use Web Gyotaku fallback")
			.setDesc(
				"Resolve existing Web Gyotaku snapshots when earlier providers fail. (Resolve-only, automatic submission is NOT supported)",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(activeSettings.defaultArchiveProviders.includes("megalodon"))
					.onChange(async (value) => {
						activeSettings.defaultArchiveProviders = value
							? Array.from(
									new Set([
										...activeSettings.defaultArchiveProviders,
										"megalodon" as const,
									]),
								)
							: activeSettings.defaultArchiveProviders.filter(
									(p) => p !== "megalodon",
								);
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Background archive.today auto-submit")
			.setDesc(
				"Experimental. When Wayback fails, submit archive.today by HTTP before resolving fallback snapshots. Disabled by default.",
			)
			.addToggle((toggle) =>
				toggle
					.setValue(activeSettings.archiveTodayExperimentalSubmit)
					.onChange(async (value) => {
						activeSettings.archiveTodayExperimentalSubmit = value;
						await this.plugin.saveSettings();
						this.refreshSettingsUi(false);
					}),
			);

		if (activeSettings.archiveTodayExperimentalSubmit) {
			containerEl.createEl("p", {
				text: "The pending queue is capped internally to avoid accidental excessive submissions.",
				cls: "setting-item-description",
			});

			new Setting(containerEl)
				.setName("archive.today submit delay between requests (ms)")
				.setDesc(
					"Delay between consecutive submit requests to be gentle on archive.today. Range: 1,000ms-10,000ms.",
				)
				.addSlider((slider) =>
					preserveLegacySliderValue(
						slider
							.setLimits(1000, 10000, 500)
							.setValue(activeSettings.archiveTodaySubmitDelayMs),
					).onChange(async (value) => {
						activeSettings.archiveTodaySubmitDelayMs = value;
						await this.plugin.saveSettings();
					}),
				);

			new Setting(containerEl)
				.setName("archive.today pending poll interval (ms)")
				.setDesc(
					"How often the plugin checks pending archive.today snapshots. Range: 15,000ms-300,000ms.",
				)
				.addSlider((slider) =>
					preserveLegacySliderValue(
						slider
							.setLimits(15000, 300000, 5000)
							.setValue(activeSettings.archiveTodayPendingPollIntervalMs),
					).onChange(async (value) => {
						activeSettings.archiveTodayPendingPollIntervalMs = value;
						await this.plugin.saveSettings();
					}),
				);

			new Setting(containerEl)
				.setName("archive.today pending poll batch size")
				.setDesc("How many pending snapshots to check per poll cycle. Range: 1-10.")
				.addSlider((slider) =>
					preserveLegacySliderValue(
						slider
							.setLimits(1, 10, 1)
							.setValue(activeSettings.archiveTodayPendingPollBatchSize),
					).onChange(async (value) => {
						activeSettings.archiveTodayPendingPollBatchSize = value;
						await this.plugin.saveSettings();
					}),
				);

			new Setting(containerEl)
				.setName("archive.today pending queue capacity")
				.setDesc(
					"Maximum number of pending items allowed in the background queue. Range: 1-100. Default: 30.",
				)
				.addSlider((slider) =>
					preserveLegacySliderValue(
						slider
							.setLimits(1, 100, 1)
							.setValue(activeSettings.archiveTodayMaxPendingCount ?? 30),
					).onChange(async (value) => {
						activeSettings.archiveTodayMaxPendingCount = value;
						await this.plugin.saveSettings();
					}),
				);

			new Setting(containerEl)
				.setName("archive.today pending max wait (ms)")
				.setDesc(
					"Max time a pending snapshot is kept before moving to failed queue. Range: 60,000ms-1,200,000ms.",
				)
				.addSlider((slider) =>
					preserveLegacySliderValue(
						slider
							.setLimits(60000, 1200000, 60000)
							.setValue(activeSettings.archiveTodayPendingMaxWaitMs),
					).onChange(async (value) => {
						activeSettings.archiveTodayPendingMaxWaitMs = value;
						await this.plugin.saveSettings();
					}),
				);
		}

		new Setting(containerEl)
			.setName("Manual save batch size")
			.setDesc("How many failed URLs to open per manual fallback command. Clamped to 1-5.")
			.addSlider((slider) =>
				preserveLegacySliderValue(
					slider.setLimits(1, 5, 1).setValue(activeSettings.manualSaveBatchSize),
				).onChange(async (value) => {
					activeSettings.manualSaveBatchSize = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Per-URL archive policies")
			.setDesc(
				"One rule per line: pattern => providers. Providers: wayback (saves), archiveToday, archiveToday:auto (saves), megalodon (resolve-only, NO auto submit). Example: ^https://x\\.com/ => archiveToday:auto",
			)
			.addTextArea((text) =>
				text
					.setPlaceholder(
						"^https://x\\.com/ => archiveToday:auto\nexample\\.com => wayback, archiveToday",
					)
					.setValue(this.serializeArchivePolicies(activeSettings.archivePolicies))
					.onChange(async (value) => {
						activeSettings.archivePolicies = this.parseArchivePolicies(value);
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName("SPN API v2").setHeading();

		const spnDesc = containerEl.createEl("p", { cls: "wa-spnDesc" });
		spnDesc.appendText(
			"These options correspond to parameters available in the Archive.org SPN API v2. ",
		);
		spnDesc.createEl("a", {
			text: "See documentation for details.",
			href: "https://docs.google.com/document/d/1Nsv52MvSjbLb2PCpHlat0gkzw0EvtSgpKHu4mk0MnrA/edit",
		});

		new Setting(containerEl)
			.setName("Capture screenshot")
			.setDesc("Request a screenshot of the page during archiving (SPN option).")
			.addToggle((toggle) =>
				toggle.setValue(activeSettings.captureScreenshot).onChange(async (value) => {
					activeSettings.captureScreenshot = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Capture all resources (capture_all=1)")
			.setDesc(
				"Attempt to capture more resources like JS, CSS, embeds (SPN option). May increase capture time/failure rate.",
			)
			.addToggle((toggle) =>
				toggle.setValue(activeSettings.captureAll).onChange(async (value) => {
					activeSettings.captureAll = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("JS behavior timeout (ms)")
			.setDesc(
				"Max time (milliseconds) to allow JS execution during capture (0 = default). (SPN option)",
			)
			.addText((text) =>
				text
					.setPlaceholder("0")
					.setValue(String(activeSettings.jsBehaviorTimeout))
					.onChange(async (value) => {
						const numValue = parseInt(value, 10);
						activeSettings.jsBehaviorTimeout =
							isNaN(numValue) || numValue < 0 ? 0 : numValue;
						await this.plugin.saveSettings();
						text.setValue(String(activeSettings.jsBehaviorTimeout));
					}),
			);

		new Setting(containerEl)
			.setName("Force GET request (force_get=1)")
			.setDesc("Force the archiver to use a GET request (SPN option).")
			.addToggle((toggle) =>
				toggle.setValue(activeSettings.forceGet).onChange(async (value) => {
					activeSettings.forceGet = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Capture outlinks (capture_outlinks=1)")
			.setDesc(
				"Attempt to capture pages linked from the main URL (SPN option). Use with caution, can be slow.",
			)
			.addToggle((toggle) =>
				toggle.setValue(activeSettings.captureOutlinks).onChange(async (value) => {
					activeSettings.captureOutlinks = value;
					await this.plugin.saveSettings();
				}),
			);
	}

	private renderSubstitutionRules(containerEl: HTMLElement): void {
		containerEl.empty();
		const activeSettings = this.plugin.activeSettings;

		if (!activeSettings.substitutionRules || activeSettings.substitutionRules.length === 0) {
			containerEl.createEl("p", {
				text: "No substitution rules defined.",
			});
			return;
		}

		activeSettings.substitutionRules.forEach((rule, index) => {
			const ruleEl = containerEl.createDiv({ cls: "wa-ruleEl" });

			const findInput = ruleEl.createEl("input", {
				type: "text",
				placeholder: "Find (text or regex)",
				cls: "wa-findInput",
			});
			findInput.value = rule.find;
			findInput.addEventListener("change", (e) => {
				rule.find = (e.target as HTMLInputElement).value;
				void this.plugin.saveSettings();
			});

			const replaceInput = ruleEl.createEl("input", {
				type: "text",
				placeholder: "Replace with",
				cls: "wa-replaceInput",
			});
			replaceInput.value = rule.replace;
			replaceInput.addEventListener("change", (e) => {
				rule.replace = (e.target as HTMLInputElement).value;
				void this.plugin.saveSettings();
			});

			const regexToggleLabel = ruleEl.createEl("label", {
				text: "Regex?",
				cls: "wa-regexToggleLabel",
			});
			const regexToggle = regexToggleLabel.createEl("input", {
				type: "checkbox",
			});
			regexToggle.checked = rule.regex;
			regexToggle.addEventListener("change", (e) => {
				rule.regex = (e.target as HTMLInputElement).checked;
				void this.plugin.saveSettings();
			});

			const removeButton = ruleEl.createEl("button", {
				text: "Remove",
				cls: "wa-removeRuleButton",
			});
			removeButton.addEventListener("click", () => {
				if (removeButton.disabled) return;
				containerEl
					.querySelectorAll<HTMLButtonElement>(".wa-removeRuleButton")
					.forEach((button) => (button.disabled = true));
				const [removedRule] = activeSettings.substitutionRules.splice(index, 1);
				runAsyncAction(
					() => this.plugin.saveSettings(),
					(error: unknown) => {
						activeSettings.substitutionRules.splice(index, 0, removedRule);
						console.error("Error removing substitution rule:", error);
						new Notice("Could not remove the substitution rule.");
					},
					() => this.renderSubstitutionRules(containerEl),
				);
			});
		});
	}

	private serializeArchivePolicies(rules: ArchivePolicyRule[]): string {
		return (rules ?? [])
			.map((rule) => {
				const providers = rule.providers.map((provider) =>
					provider === "archiveToday" && rule.archiveTodayExperimentalSubmit
						? "archiveToday:auto"
						: provider,
				);
				return `${rule.pattern} => ${providers.join(", ")}`;
			})
			.join("\n");
	}

	private parseArchivePolicies(value: string): ArchivePolicyRule[] {
		const validProviders = new Set<ArchiveServiceId>(["wayback", "archiveToday", "megalodon"]);

		return value
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line.length > 0)
			.map((line) => {
				const [patternPart, providerPart = ""] = line.split("=>");
				const rawProviders = providerPart
					.split(",")
					.map((provider) => provider.trim())
					.filter((provider) => provider.length > 0);

				const archiveTodayExperimentalSubmit = rawProviders.includes("archiveToday:auto");

				const providers = rawProviders
					.map((provider) =>
						provider === "archiveToday:auto" ? "archiveToday" : provider,
					)
					.filter((provider): provider is ArchiveServiceId =>
						validProviders.has(provider as ArchiveServiceId),
					);

				const normalizedProviders: ArchiveServiceId[] =
					providers.length > 0 ? providers : ["wayback"];

				return {
					pattern: patternPart.trim(),
					providers: normalizedProviders,
					archiveTodayExperimentalSubmit,
				};
			})
			.filter((rule) => rule.pattern.length > 0);
	}

	private async handleCreateProfileClick(): Promise<void> {
		const modal = new ProfileNameModal(this.app, async (newName: string | null) => {
			if (newName && !this.plugin.data.profiles[newName]) {
				this.plugin.data.profiles[newName] = {
					...DEFAULT_SETTINGS,
				};
				this.plugin.data.activeProfileId = newName;
				await this.plugin.saveSettings();
				this.refreshSettingsUi(true);
				new Notice(`Profile "${newName}" created and activated.`);
			} else if (newName) {
				new Notice(`Profile "${newName}" already exists.`);
			} else {
				new Notice("Profile creation cancelled.");
			}
		});
		modal.open();
	}

	private async handleRenameProfileClick(): Promise<void> {
		const currentId = this.plugin.data.activeProfileId;
		if (currentId === "default") {
			new Notice("Cannot rename the default profile.");
			return;
		}

		const modal = new ProfileNameModal(
			this.app,
			async (newName: string | null) => {
				if (newName && newName !== currentId && !this.plugin.data.profiles[newName]) {
					this.plugin.data.profiles[newName] = this.plugin.data.profiles[currentId];
					delete this.plugin.data.profiles[currentId];
					this.plugin.data.activeProfileId = newName;
					await this.plugin.saveSettings();
					this.refreshSettingsUi(true);
					new Notice(`Profile "${currentId}" renamed to "${newName}".`);
				} else if (newName === currentId) {
					new Notice("New name is the same as the current name.");
				} else if (newName) {
					new Notice(`Profile "${newName}" already exists.`);
				} else {
					new Notice("Profile rename cancelled.");
				}
			},
			currentId,
		);
		modal.open();
	}

	private async handleDeleteProfileClick(): Promise<void> {
		const profileIdToDelete = this.plugin.data.activeProfileId;
		if (profileIdToDelete === "default") {
			new Notice("Cannot delete the default profile.");
			return;
		}

		new ConfirmationModal(
			this.app,
			"Delete profile?",
			`Are you sure you want to delete the profile "${profileIdToDelete}"? This cannot be undone.`,
			"Yes, delete profile",
			async (confirmed: boolean) => {
				if (confirmed) {
					delete this.plugin.data.profiles[profileIdToDelete];
					this.plugin.data.activeProfileId = "default";
					await this.plugin.saveSettings();
					this.refreshSettingsUi(true);
					new Notice(`Profile "${profileIdToDelete}" deleted.`);
				} else {
					new Notice("Profile deletion cancelled.");
				}
			},
		).open();
	}
}

export { WaybackArchiverSettingTab };
