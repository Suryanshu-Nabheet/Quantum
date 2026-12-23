/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { AgentConfig } from "../index.js";
import type { ConfigHandler } from "../config/ConfigHandler.js";

const OLLAMA_DISCOVERY_INTERVAL_MS = 10_000;
const OLLAMA_DISCOVERY_TIMEOUT_MS = 1_500;

/** Owns retries and cancellation for local model discovery. */
export class LocalModelDiscovery {
  private ollamaDiscoveryTimer: ReturnType<typeof setTimeout> | undefined;
  private ollamaDiscoveryAbortController: AbortController | undefined;
  private ollamaDiscoveryInFlight = false;
  private isDisposed = false;

  constructor(private readonly configHandler: ConfigHandler) {}

  /** Retry local Ollama discovery while a configured server has no live models. */
  schedule(config: AgentConfig | undefined): void {
    if (
      this.isDisposed ||
      !config ||
      this.ollamaDiscoveryTimer ||
      this.ollamaDiscoveryInFlight
    ) {
      return;
    }

    const configuredOllama = config.configuredModels?.find(
      (model) =>
        (model.underlyingProviderName || model.provider).toLowerCase() ===
          "ollama" &&
        model.model === "AUTODETECT",
    );
    if (!configuredOllama) {
      return;
    }

    const liveOllamaModels = Object.values(config.modelsByRole)
      .flat()
      .some(
        (model) => model.underlyingProviderName.toLowerCase() === "ollama",
      );
    if (liveOllamaModels) {
      return;
    }

    this.ollamaDiscoveryTimer = setTimeout(() => {
      this.ollamaDiscoveryTimer = undefined;
      this.ollamaDiscoveryInFlight = true;
      const abortController = new AbortController();
      this.ollamaDiscoveryAbortController = abortController;
      void (async () => {
        try {
          const { default: Ollama } = await import("./llms/Ollama");
          const ollama = new Ollama({
            model: "AUTODETECT",
            apiBase: configuredOllama.apiBase,
            apiKey: configuredOllama.apiKey,
          });
          let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
          const timeout = new Promise<never>((_, reject) => {
            timeoutHandle = setTimeout(
              () => {
                abortController.abort();
                reject(new Error("Ollama discovery timed out"));
              },
              OLLAMA_DISCOVERY_TIMEOUT_MS,
            );
          });
          let models: string[];
          try {
            models = await Promise.race([
              ollama.listModels(abortController.signal),
              timeout,
            ]);
          } finally {
            if (timeoutHandle) {
              clearTimeout(timeoutHandle);
            }
          }
          if (!this.isDisposed && models.length > 0) {
            await this.configHandler.reloadConfig(
              "Ollama server became available",
            );
          }
        } catch {
          // The local server is still unavailable; retry without disturbing chat.
        } finally {
          this.ollamaDiscoveryInFlight = false;
          if (this.ollamaDiscoveryAbortController === abortController) {
            this.ollamaDiscoveryAbortController = undefined;
          }
          if (!this.isDisposed) {
            try {
              const { config: currentConfig } =
                await this.configHandler.loadConfig();
              this.schedule(currentConfig);
            } catch {
              // Config reload failures are handled by the config lifecycle.
            }
          }
        }
      })();
    }, OLLAMA_DISCOVERY_INTERVAL_MS);
  }

  dispose(): void {
    this.isDisposed = true;
    this.ollamaDiscoveryAbortController?.abort();
    this.ollamaDiscoveryAbortController = undefined;
    if (this.ollamaDiscoveryTimer) {
      clearTimeout(this.ollamaDiscoveryTimer);
      this.ollamaDiscoveryTimer = undefined;
    }
  }
}
