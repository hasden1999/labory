'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const DEFAULT_MAX_FILES = 3;

/**
 * Synchronous-handle rotating file stream for 24/7 desktop logs (AUD-65).
 * Closes the OS file descriptor BEFORE renameSync on Windows so log rotation
 * never fails with EBUSY/EPERM and disk usage stays strictly bounded.
 */
class RotatingFileStream {
  constructor(filePath, options = {}) {
    this.filePath = String(filePath);
    this.maxBytes =
      Number.isFinite(Number(options.maxBytes)) && Number(options.maxBytes) > 0
        ? Math.floor(Number(options.maxBytes))
        : DEFAULT_MAX_BYTES;
    this.maxFiles =
      Number.isFinite(Number(options.maxFiles)) && Number(options.maxFiles) >= 1
        ? Math.floor(Number(options.maxFiles))
        : DEFAULT_MAX_FILES;

    this.fd = null;
    this.bytesWritten = 0;
    this.closed = false;
    this.rotationCount = 0;

    this._open();
  }

  _open() {
    if (this.closed) return;
    try {
      const dir = path.dirname(this.filePath);
      if (dir && !fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (fs.existsSync(this.filePath)) {
        try {
          const stat = fs.statSync(this.filePath);
          this.bytesWritten = stat.size || 0;
        } catch {
          this.bytesWritten = 0;
        }
        if (this.bytesWritten >= this.maxBytes) {
          this._rotateFiles();
          this.bytesWritten = 0;
        }
      } else {
        this.bytesWritten = 0;
      }
      this.fd = fs.openSync(this.filePath, 'a');
    } catch {
      this.fd = null;
    }
  }

  _closeFd() {
    if (this.fd !== null) {
      try {
        fs.closeSync(this.fd);
      } catch {}
      this.fd = null;
    }
  }

  _rotateFiles() {
    this._closeFd();
    const keepBackups = Math.max(1, this.maxFiles - 1);

    // Delete oldest archive if exceeding maxFiles (active file + keepBackups archives = maxFiles)
    const oldest = `${this.filePath}.${keepBackups}`;
    if (fs.existsSync(oldest)) {
      try {
        fs.unlinkSync(oldest);
      } catch {}
    }

    // Shift .<i-1> -> .<i>
    for (let i = keepBackups - 1; i >= 1; i -= 1) {
      const src = `${this.filePath}.${i}`;
      const dest = `${this.filePath}.${i + 1}`;
      if (fs.existsSync(src)) {
        try {
          if (fs.existsSync(dest)) fs.unlinkSync(dest);
          fs.renameSync(src, dest);
        } catch {}
      }
    }

    // Move active log -> .1
    if (fs.existsSync(this.filePath)) {
      const firstArchive = `${this.filePath}.1`;
      try {
        if (fs.existsSync(firstArchive)) fs.unlinkSync(firstArchive);
        fs.renameSync(this.filePath, firstArchive);
        this.rotationCount += 1;
      } catch {
        // Fallback truncate if another reader holds a temporary lock on Windows
        try {
          fs.truncateSync(this.filePath, 0);
        } catch {}
      }
    }
  }

  write(chunk) {
    if (this.closed || chunk === undefined || chunk === null) return false;
    try {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      if (buf.length === 0) return true;

      if (this.bytesWritten + buf.length > this.maxBytes && this.bytesWritten > 0) {
        this._rotateFiles();
        this.bytesWritten = 0;
      }

      if (this.fd === null) {
        this._open();
      }
      if (this.fd === null) return false;

      fs.writeSync(this.fd, buf, 0, buf.length);
      this.bytesWritten += buf.length;
      return true;
    } catch {
      return false;
    }
  }

  end(finalChunk) {
    if (finalChunk !== undefined && finalChunk !== null) {
      this.write(finalChunk);
    }
    this.close();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this._closeFd();
  }

  isOpen() {
    return !this.closed && this.fd !== null;
  }
}

module.exports = {
  RotatingFileStream,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_FILES,
};
