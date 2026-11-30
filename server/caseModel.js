/*
 * =============================================================================
 * caseModel.js
 * =============================================================================
 *
 * PURPOSE:
 *   The Mongoose schema and model for one fraud case, which defines the exact
 *   shape stored in MongoDB.
 *
 * WHAT TO BUILD:
 *   - caseSchema: a mongoose.Schema matching the CASE SHAPE below
 *   - Pass the option { timestamps: true }, so createdAt is added
 *     automatically
 *   - export default mongoose.model("Case", caseSchema)
 *
 * CASE SHAPE (the same field names are used in agent/gemini_agent.py and
 * CasePage.jsx). Most fields come straight from the Python agent's reply.
 *   {
 *     text, transcript, language,
 *     category,                // a code from agent/data.py
 *     urgency,                 // "critical" | "high" | "medium" | "low"
 *     details: { suspectName, suspectPhone, suspectUpiId, bank, utr, amount, paymentApp, dateTime },
 *     missingFields: [],       // e.g. ["utr", "bank"]
 *     actions: [],             // first steps in order, e.g. "Call 1930 now"
 *     draft: { en, hi },
 *     legalSections: [],
 *     helplines: [],
 *     usedFallback,            // true if Gemini failed
 *     createdAt
 *   }
 *
 *   Suggested types:
 *     text, transcript, language, category → String
 *     urgency → String, with enum ["critical", "high", "medium", "low"]
 *     details → a nested object. amount → Number; everything else → String.
 *     missingFields, actions → [String]
 *     draft → { en: String, hi: String }
 *     legalSections, helplines → arrays of small objects (sent by the agent, from agent/data.py)
 *     usedFallback → Boolean, default false
 *
 * TALKS TO:
 *   - server.js → uses Case.create(...) and Case.findById(id)
 *
 * STEPS:
 *   1. Import mongoose.
 *   2. Write the schema with the simple fields first (text, category, urgency).
 *   3. Add the nested details and draft objects, and the arrays.
 *   4. Add { timestamps: true }, then export the model.
 *   5. Test it by saving one fake case from server.js and looking at it in
 *      MongoDB Compass.
 *
 * CONCEPTS TO LEARN:
 *   - Mongoose schema and model
 *   - Field types, nested objects and arrays
 *   - enum validation and default values
 *   - The timestamps option
 */

import mongoose from "mongoose";

const detailsSchema = new mongoose.Schema(
  {
    suspectName: { type: String, default: null },
    suspectPhone: { type: String, default: null },
    suspectUpiId: { type: String, default: null },
    bank: { type: String, default: null },
    utr: { type: String, default: null },
    amount: { type: Number, default: null },
    paymentApp: { type: String, default: null },
    dateTime: { type: String, default: null },
  },
  { _id: false }
);

const legalSectionSchema = new mongoose.Schema(
  {
    act: String,
    section: String,
    note: String,
  },
  { _id: false }
);

const helplineSchema = new mongoose.Schema(
  {
    name: String,
    phone: { type: String, default: null },
    url: { type: String, default: null },
  },
  { _id: false }
);

const caseSchema = new mongoose.Schema(
  {
    text: { type: String, default: "" },
    transcript: { type: String, default: "" },
    language: { type: String, enum: ["en", "hi", "kn"], default: "en" },
    category: { type: String, default: "OTHER" },
    urgency: {
      type: String,
      enum: ["critical", "high", "medium", "low"],
      default: "medium",
    },
    details: { type: detailsSchema, default: () => ({}) },
    missingFields: { type: [String], default: [] },
    actions: { type: [String], default: [] },
    // en is written with the analysis. hi and kn are translated on demand
    // (POST /api/cases/:id/draft/:lang) and saved here.
    draft: {
      en: { type: String, default: "" },
      hi: { type: String, default: "" },
      kn: { type: String, default: "" },
    },
    legalSections: { type: [legalSectionSchema], default: [] },
    helplines: { type: [helplineSchema], default: [] },
    usedFallback: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export default mongoose.model("Case", caseSchema);
