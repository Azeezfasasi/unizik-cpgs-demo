import { Schema, model, models, Types, type InferSchemaType, type Model } from 'mongoose';

/** Every gateway webhook received, keyed by its event id so a repeated delivery is skipped. */
const WebhookEventSchema = new Schema({
  gateway:   { type: String, required: true },
  eventId:   { type: String, required: true, unique: true },
  event:     { type: String, required: true },
  reference: { type: String, index: true },
  payload:   Schema.Types.Mixed,
}, { timestamps: true });

export type WebhookEventDoc = InferSchemaType<typeof WebhookEventSchema> & { _id: Types.ObjectId };
export default (models.WebhookEvent as Model<WebhookEventDoc>) || model<WebhookEventDoc>('WebhookEvent', WebhookEventSchema);
