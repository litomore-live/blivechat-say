// Keep the original diagnostic for the plugin and CLI. The console can show either language.
export class LocalizedError extends Error {
  constructor(english, chinese, options) {
    super(chinese, options);
    this.english = english;
  }
}
