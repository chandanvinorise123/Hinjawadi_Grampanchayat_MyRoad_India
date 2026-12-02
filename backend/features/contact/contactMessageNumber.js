const ContactMessage = require("../../models/ContactMessage");
const ContactMessageCounter = require("../../models/ContactMessageCounter");

const subjectPrefixes = Object.freeze({
  pothole: "pot",
  safety: "safe",
  waterlogging: "water",
  streetlight: "light",
  maintenance: "maint",
  tracking: "track",
  project: "proj",
  gis: "gis",
  technical: "tech",
  other: "other",
});
const allowedSubjects = new Set(Object.keys(subjectPrefixes));

const getNextContactMessageNumber = async (subject) => {
  const normalizedSubject = String(subject || "").trim().toLowerCase();
  const prefix = subjectPrefixes[normalizedSubject];
  if (!prefix) {
    throw new Error(`Cannot generate a contact reference for subject: ${subject}`);
  }

  let counter;
  try {
    counter = await ContactMessageCounter.findOneAndUpdate(
      { _id: normalizedSubject },
      { $inc: { sequence: 1 } },
      { new: true, upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    counter = await ContactMessageCounter.findOneAndUpdate(
      { _id: normalizedSubject },
      { $inc: { sequence: 1 } },
      { new: true }
    );
  }

  if (!counter) {
    throw new Error(`Failed to allocate a contact reference for ${normalizedSubject}`);
  }

  return `${prefix}-${String(counter.sequence).padStart(2, "0")}`;
};

const ensureContactMessageNumber = async (contactMessage) => {
  if (!contactMessage) return "";
  if (contactMessage.contactMessageNumber) {
    return contactMessage.contactMessageNumber;
  }

  const contactMessageNumber = await getNextContactMessageNumber(
    contactMessage.subject
  );
  const updatedMessage = await ContactMessage.findOneAndUpdate(
    {
      _id: contactMessage._id,
      $or: [
        { contactMessageNumber: { $exists: false } },
        { contactMessageNumber: null },
        { contactMessageNumber: "" },
      ],
    },
    { $set: { contactMessageNumber } },
    { new: true }
  ).select("contactMessageNumber");

  if (updatedMessage?.contactMessageNumber) {
    return updatedMessage.contactMessageNumber;
  }

  const existingMessage = await ContactMessage.findById(contactMessage._id)
    .select("contactMessageNumber");
  if (existingMessage?.contactMessageNumber) {
    return existingMessage.contactMessageNumber;
  }

  throw new Error(
    `Failed to persist a contact reference for message ${contactMessage._id}`
  );
};

module.exports = {
  allowedSubjects,
  getNextContactMessageNumber,
  ensureContactMessageNumber,
};
