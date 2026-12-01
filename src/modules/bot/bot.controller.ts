import type { Request, Response } from "express";
import { botConnection } from "./bot.connection";
import { botService } from "./bot.service";
import { botSettingsSchema } from "./bot.settings";

export const botController = {
  async getSettings(_req: Request, res: Response) {
    res.json(await botService.getSettings());
  },

  async saveSettings(req: Request, res: Response) {
    const settings = botSettingsSchema.parse(req.body);
    res.json(await botService.saveSettings(settings));
  },

  async connection(_req: Request, res: Response) {
    res.json(await botConnection.status());
  },

  async restart(_req: Request, res: Response) {
    res.json(await botConnection.restart());
  },

  async pair(_req: Request, res: Response) {
    res.json(await botConnection.pair());
  },

  async logout(_req: Request, res: Response) {
    res.json(await botConnection.logout());
  },
};
