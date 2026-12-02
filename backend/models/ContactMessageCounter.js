const mongoose = require("mongoose");

const contactMessageCounterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  sequence: { type: Number, default: 0 },
});

module.exports = mongoose.model(
  "ContactMessageCounter",
  contactMessageCounterSchema
);
