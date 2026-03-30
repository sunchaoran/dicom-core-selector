"use strict";

function createCliProgressRenderer(stream = process.stderr) {
  let lastLineLength = 0;
  let isRendering = false;

  function update(event) {
    if (!stream.isTTY) {
      return;
    }

    if (Number.isFinite(event.current) && Number.isFinite(event.total) && event.total > 0) {
      const line = formatProgressLine(event);
      renderLine(line);
      return;
    }

    const message = event.message || event.label;
    if (!message) {
      return;
    }

    clearLine();
    stream.write(`${message}\n`);
  }

  function finish() {
    if (!stream.isTTY) {
      return;
    }
    clearLine();
  }

  function renderLine(line) {
    const padding = lastLineLength > line.length ? " ".repeat(lastLineLength - line.length) : "";
    stream.write(`\r${line}${padding}`);
    lastLineLength = line.length;
    isRendering = true;
  }

  function clearLine() {
    if (!isRendering) {
      return;
    }
    stream.write(`\r${" ".repeat(lastLineLength)}\r`);
    lastLineLength = 0;
    isRendering = false;
  }

  return {
    finish,
    update,
  };
}

function formatProgressLine(event) {
  const width = 24;
  const ratio = Math.max(0, Math.min(1, event.current / event.total));
  const filled = Math.round(width * ratio);
  const bar = `${"#".repeat(filled)}${"-".repeat(width - filled)}`;
  const percent = `${Math.round(ratio * 100)}`.padStart(3, " ");
  const unit = event.unit || "items";
  const label = event.label || event.phase || "Working";
  return `[${bar}] ${percent}% ${label} (${event.current}/${event.total} ${unit})`;
}

module.exports = {
  createCliProgressRenderer,
};
