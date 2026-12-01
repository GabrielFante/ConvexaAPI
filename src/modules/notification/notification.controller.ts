import type { Request, Response } from "express";
import { notificationService } from "./notification.service";
import { notificationSettingsSchema } from "./notification.settings";
import {
  claimSchema,
  markDeliveredSchema,
  markReadSchema,
  panelFeedQuerySchema,
  pendingEventsQuerySchema,
} from "./notification.schema";

export const notificationController = {
  async feed(req: Request, res: Response) {
    const { limit } = panelFeedQuerySchema.parse(req.query);
    res.json(await notificationService.panelFeed(limit));
  },

  async markRead(req: Request, res: Response) {
    const { ids } = markReadSchema.parse(req.body ?? {});
    res.json(await notificationService.markRead(ids));
  },

  async getSettings(_req: Request, res: Response) {
    res.json(await notificationService.getSettings());
  },

  async saveSettings(req: Request, res: Response) {
    const settings = notificationSettingsSchema.parse(req.body);
    res.json(await notificationService.saveSettings(settings));
  },

  async pending(req: Request, res: Response) {
    const { limit } = pendingEventsQuerySchema.parse(req.query);
    res.json(await notificationService.pending(limit));
  },

  async markDelivered(req: Request, res: Response) {
    const { ids } = markDeliveredSchema.parse(req.body);
    res.json(await notificationService.markDelivered(ids));
  },

  async due(_req: Request, res: Response) {
    res.json(await notificationService.due());
  },

  async claim(req: Request, res: Response) {
    const { businessId, key } = claimSchema.parse(req.body);
    res.json(await notificationService.claim(businessId, key));
  },
};
