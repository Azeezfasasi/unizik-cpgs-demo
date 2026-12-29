import { Schema, model, models, Types, type InferSchemaType, type Model } from 'mongoose';
import { REQUEST_KINDS, REQUEST_STATUSES } from '@/lib/request-status';

const EventSchema = new Schema({
  at:     { type: Date, default: Date.now },
  status: { type: String, required: true },
  /** Staff member; empty for the student or the system. */
  by:     { type: Types.ObjectId, ref: 'User' },
  byName: String,
  note:   String,
}, { _id: false });

/**
 * A student's request for a statement of result or transcript, made on the public request site.
 * It reaches the Records Unit only once its payment is confirmed, and a document can only be
 * generated through a paid and confirmed request (see claimForIssue in lib/requests.ts).
 */
const DocumentRequestSchema = new Schema({
  requestNo:  { type: String, required: true, unique: true },          // REQ-26-8F3K9Q2M
  kind:       { type: String, enum: REQUEST_KINDS, required: true },
  record:     { type: Types.ObjectId, ref: 'GraduandRecord', required: true, index: true },
  // Snapshot of the record when requested, for lists and search.
  matricNo:   { type: String, required: true, uppercase: true, index: true },
  surname:    { type: String, required: true },
  otherNames: { type: String, required: true },
  faculty:        { type: Types.ObjectId, ref: 'Faculty' },
  facultyName:    { type: String, default: '' },
  department:     { type: Types.ObjectId, ref: 'Department', required: true },
  departmentName: { type: String, required: true },
  programmeName:  { type: String, required: true },
  sessionLabel:   { type: String, required: true },
  // Given by the person making the request.
  email:      { type: String, required: true, lowercase: true, trim: true },
  phone:      { type: String, required: true, trim: true },
  purpose:    String,
  /** Who the document is addressed to, and where it is sent. */
  recipientName:    { type: String, required: true },
  recipientAddress: String,
  deliverTo:  { type: [String], default: [] },
  /** Addresses the document has actually been emailed to. */
  sentTo:     { type: [String], default: [] },
  status:     { type: String, enum: REQUEST_STATUSES, default: 'AWAITING_PAYMENT' },
  /** The payment that settled this request. */
  payment:    { type: Types.ObjectId, ref: 'RequestPayment' },
  paidAt:     Date,
  confirmedBy: { type: Types.ObjectId, ref: 'User' },
  confirmedAt: Date,
  /** The issued document. */
  document:   { type: Types.ObjectId, ref: 'Verification', index: { sparse: true } },
  sentAt:     Date,
  declinedReason: String,
  events:     { type: [EventSchema], default: [] },
}, { timestamps: true });

DocumentRequestSchema.index({ status: 1, paidAt: 1 });

export type DocumentRequestDoc = InferSchemaType<typeof DocumentRequestSchema> & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
export default (models.DocumentRequest as Model<DocumentRequestDoc>) || model<DocumentRequestDoc>('DocumentRequest', DocumentRequestSchema);
