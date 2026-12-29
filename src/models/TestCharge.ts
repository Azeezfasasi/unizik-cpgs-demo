import { Schema, model, models, type Model } from 'mongoose';

/**
 * Outcome chosen on the built-in test checkout (development only, when no Paystack key is set):
 * what the test gateway's verify() reports for a reference.
 */
type TestChargeDoc = { reference: string; status: 'success' | 'failed' | 'abandoned'; amount: number };

const TestChargeSchema = new Schema<TestChargeDoc>({
  reference: { type: String, required: true, unique: true },
  status:    { type: String, required: true },
  amount:    { type: Number, required: true },
}, { timestamps: true });

export default (models.TestCharge as Model<TestChargeDoc>) || model<TestChargeDoc>('TestCharge', TestChargeSchema);
