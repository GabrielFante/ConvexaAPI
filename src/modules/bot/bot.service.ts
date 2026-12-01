import { botRepository } from "./bot.repository";
import { type BotSettings, resolveBotSettings } from "./bot.settings";

export const botService = {
  async getSettings() {
    return resolveBotSettings(await botRepository.getSettings());
  },

  async saveSettings(settings: BotSettings) {
    await botRepository.saveSettings(settings);
    return settings;
  },
};
