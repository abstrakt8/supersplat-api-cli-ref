import path from 'node:path';
import { formatBytes, formatDuration, plural } from './utils.js';

const colors = {
  cyan: '\x1b[36m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  reset: '\x1b[0m',
  yellow: '\x1b[33m'
};

export function createReporter({ json, progress, stderr }) {
  if (json) {
    return new SilentReporter();
  }

  return new HumanReporter({
    progress: progress && stderr.isTTY,
    stderr,
    useColor: stderr.isTTY && !process.env.NO_COLOR
  });
}

class SilentReporter {
  account() {}
  file() {}
  step() {}
  note() {}
  progress() {
    return new SilentProgress();
  }
  success() {}
}

class SilentProgress {
  addBytes() {}
  finish() {}
}

class HumanReporter {
  constructor({ progress, stderr, useColor }) {
    this.progressEnabled = progress;
    this.stderr = stderr;
    this.useColor = useColor;
    this.activeProgress = null;
  }

  account(me) {
    const name = me.username || me.id;
    this.stderr.write(`${this.color('cyan', 'SuperSplat')}\n\n`);
    this.stderr.write(`Signed in as ${name}\n`);
  }

  file({ filePath, size, sourceFormat }) {
    this.stderr.write(`${path.basename(filePath)}  ${formatBytes(size)}  ${sourceFormat.toUpperCase()}\n\n`);
  }

  step(message) {
    this.clearProgress();
    this.stderr.write(`${message}\n`);
  }

  note(message) {
    this.clearProgress();
    this.stderr.write(`${this.color('dim', message)}\n`);
  }

  progress({ totalBytes, uploadedBytes, totalParts }) {
    this.activeProgress = new HumanProgress({
      enabled: this.progressEnabled,
      stderr: this.stderr,
      totalBytes,
      totalParts,
      uploadedBytes
    });
    return this.activeProgress;
  }

  success({ editUrl, splat }) {
    this.clearProgress();
    this.stderr.write('\n');
    this.stderr.write(`${this.color('green', 'Scene uploaded')}\n\n`);
    if (editUrl) {
      this.stderr.write(`Please continue here: "${editUrl}"\n\n`);
    }
    this.stderr.write(`ID          ${splat.id}\n`);
    this.stderr.write(`Status      ${statusLabel(splat.status, this)}\n`);
    this.stderr.write(`Visibility  ${splat.visibility}\n`);
    this.stderr.write(`View        ${splat.viewerUrl}\n`);
  }

  clearProgress() {
    if (this.activeProgress) {
      this.activeProgress.clear();
      this.activeProgress = null;
    }
  }

  color(name, text) {
    if (!this.useColor) {
      return text;
    }
    return `${colors[name]}${text}${colors.reset}`;
  }
}

class HumanProgress {
  constructor({ enabled, stderr, totalBytes, totalParts, uploadedBytes }) {
    this.enabled = enabled;
    this.stderr = stderr;
    this.totalBytes = totalBytes;
    this.totalParts = totalParts;
    this.uploadedBytes = uploadedBytes;
    this.startBytes = uploadedBytes;
    this.startedAt = Date.now();
    this.lastRender = 0;

    this.render(true);
  }

  addBytes(bytes) {
    this.uploadedBytes += bytes;
    this.render(false);
  }

  finish() {
    this.uploadedBytes = this.totalBytes;
    this.render(true);
    if (this.enabled) {
      this.stderr.write('\n');
    }
  }

  clear() {
    if (this.enabled) {
      this.stderr.write('\r\x1b[K');
    }
  }

  render(force) {
    if (!this.enabled) {
      return;
    }

    const now = Date.now();
    if (!force && now - this.lastRender < 80) {
      return;
    }
    this.lastRender = now;

    const elapsedSeconds = Math.max((now - this.startedAt) / 1000, 0.001);
    const uploadedDuringRun = Math.max(this.uploadedBytes - this.startBytes, 0);
    const speed = uploadedDuringRun / elapsedSeconds;
    const remainingBytes = Math.max(this.totalBytes - this.uploadedBytes, 0);
    const eta = speed > 0 ? formatDuration(remainingBytes / speed) : '--:--';
    const percent = Math.min(this.uploadedBytes / this.totalBytes, 1);
    const filled = Math.round(percent * 20);
    const bar = `${'#'.repeat(filled)}${'-'.repeat(20 - filled)}`;
    const line =
      `Uploading ${plural(this.totalParts, 'part')}  ` +
      `[${bar}]  ${Math.round(percent * 100)}%  ` +
      `${formatBytes(speed)}/s  ${eta} left`;

    this.stderr.write(`\r\x1b[K${line}`);
  }
}

function statusLabel(status, reporter) {
  if (status === 'completed') {
    return reporter.color('green', status);
  }
  if (status === 'failed') {
    return reporter.color('red', status);
  }
  if (status === 'processing') {
    return reporter.color('yellow', status);
  }
  return status;
}
