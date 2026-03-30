"use strict";

const LONG_VR = new Set(["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UR", "UT", "UN"]);

const TARGET_TAGS = {
  "0008,0060": "modality",
  "0008,1030": "studyDescription",
  "0008,103E": "seriesDescription",
  "0018,0050": "sliceThickness",
  "0018,1210": "convolutionKernel",
  "0020,000E": "seriesInstanceUID",
  "0020,0011": "seriesNumber",
  "0020,0013": "instanceNumber",
  "0020,0032": "imagePositionPatient",
  "0028,0010": "rows",
  "0028,0011": "columns",
};

module.exports = {
  LONG_VR,
  TARGET_TAGS,
};
