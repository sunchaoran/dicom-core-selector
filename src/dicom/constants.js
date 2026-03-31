"use strict";

const LONG_VR = new Set(["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UR", "UT", "UN"]);

const TARGET_TAGS = {
  "0008,0020": { fieldName: "studyDate", vr: "DA" },
  "0008,0021": { fieldName: "seriesDate", vr: "DA" },
  "0008,0023": { fieldName: "contentDate", vr: "DA" },
  "0008,0030": { fieldName: "studyTime", vr: "TM" },
  "0008,0031": { fieldName: "seriesTime", vr: "TM" },
  "0008,0033": { fieldName: "contentTime", vr: "TM" },
  "0008,0060": { fieldName: "modality", vr: "CS" },
  "0008,1030": { fieldName: "studyDescription", vr: "LO" },
  "0008,103E": { fieldName: "seriesDescription", vr: "LO" },
  "0010,0010": { fieldName: "patientName", vr: "PN" },
  "0010,0020": { fieldName: "patientId", vr: "LO" },
  "0010,0030": { fieldName: "patientBirthDate", vr: "DA" },
  "0010,0040": { fieldName: "patientSex", vr: "CS" },
  "0018,0050": { fieldName: "sliceThickness", vr: "DS" },
  "0018,1210": { fieldName: "convolutionKernel", vr: "SH" },
  "0020,000D": { fieldName: "studyInstanceUID", vr: "UI" },
  "0020,000E": { fieldName: "seriesInstanceUID", vr: "UI" },
  "0020,0011": { fieldName: "seriesNumber", vr: "IS" },
  "0020,0013": { fieldName: "instanceNumber", vr: "IS" },
  "0020,0032": { fieldName: "imagePositionPatient", vr: "DS" },
  "0028,0010": { fieldName: "rows", vr: "US" },
  "0028,0011": { fieldName: "columns", vr: "US" },
};

module.exports = {
  LONG_VR,
  TARGET_TAGS,
};
