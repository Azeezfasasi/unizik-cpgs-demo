import { Schema, model, models, Types, type InferSchemaType, type Model } from 'mongoose';
import { PAYMENT_STATUSES, REQUEST_KINDS } from '@/lib/request-status';

/**
 * One attempt to pay for a document request. Names and amounts are a snapshot taken when it was
 * started, so the history stays true if fees change later. All amounts are in kobo.
 */
const RequestPaymentSchema = new Schema({
  reference:  { type: String, required: true, unique: true },          // sent to the gateway
  gateway:    { type: String, required: true },
  /** The gateway's own id when it differs from ours: Credo's transRef, Remita's RRR. */
  gatewayRef: { type: String, index: { sparse: true } },
  request:    { type: Types.ObjectId, ref: 'DocumentRequest', required: true, index: true },
  requestNo:  { type: String, required: true, index: true },
  kind:       { type: String, enum: REQUEST_KINDS, required: true },
  matricNo:   { type: String, required: true, index: true },
  surname:    { type: String, required: true },
  otherNames: { type: String, required: true },
  email:      { type: String, required: true },
  phone:      { type: String, required: true },
  faculty:        { type: Types.ObjectId, ref: 'Faculty' },
  facultyName:    { type: String, default: '' },
  department:     { type: Types.ObjectId, ref: 'Department', required: true },
  departmentName: { type: String, required: true },
  programmeName:  { type: String, required: true },
  sessionLabel:   { type: String, required: true },
  amount:  { type: Number, required: true },   // the document fee
  charges: { type: Number, required: true },   // gateway charge paid by the student
  total:   { type: Number, required: true },   // what the gateway must confirm
  status:  { type: String, enum: PAYMENT_STATUSES, default: 'pending' },
  /** Set when something needs a person to look, e.g. a different amount or a second payment. */
  flag:    String,
  gatewayResponse: Schema.Types.Mixed,
  paidAt:        Date,
  verifiedBy:    { type: String, enum: ['webhook', 'callback', 'requery', 'staff'] },
  lastCheckedAt: Date,
}, { timestamps: true });

RequestPaymentSchema.index({ status: 1, paidAt: -1 });
RequestPaymentSchema.index({ status: 1, createdAt: 1 });
RequestPaymentSchema.index({ createdAt: -1 });

export type RequestPaymentDoc = InferSchemaType<typeof RequestPaymentSchema> & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
export default (models.RequestPayment as Model<RequestPaymentDoc>) || model<RequestPaymentDoc>('RequestPayment', RequestPaymentSchema);
