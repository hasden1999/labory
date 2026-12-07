#!/usr/bin/env node
// ==============================================================================
// Labryo LIMS — Independent Thin Client GitHub Release Publisher
// يرفع نسخ الأجهزة الفرعية (Win 10/11 x64 + Win 7/8/8.1 x64) وبصماتها SHA-256
// بشكل مستقل إلى GitHub Releases دون المساس بملفات السيرفر الرئيسي أو latest.yml
// ==============================================================================
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { OWNER, REPO, inspectThinClientBuilds } = require('./publish_desktop_release');

const rootDir = path.resolve(__dirname, '../..');
const desktopPkg = require(path.join(rootDir, 'apps', 'desktop', 'package.json'));

function resolveGhToken() {
  const envPath = path.join(rootDir, '.env');
  let token = '';
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    const m = content.match(/GH_TOKEN=([^\r\n]+)/);
    if (m) token = m[1].trim();
  }
  return token || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
}

function apiRequest(token, apiPath, method = 'GET', body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'api.github.com',
        path: apiPath,
        method,
        headers: {
          'User-Agent': 'Labryo-ThinClient-Publisher',
          Authorization: `token ${token}`,
          Accept: 'application/vnd.github.v3+json',
          ...headers,
          ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: data ? JSON.parse(data) : null });
          } catch {
            resolve({ status: res.statusCode, raw: data });
          }
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function uploadAsset(token, uploadUrlTemplate, filePath, fileName) {
  return new Promise((resolve, reject) => {
    const cleanUrl = uploadUrlTemplate.split('{')[0];
    const uploadUrl = new URL(cleanUrl);
    uploadUrl.searchParams.set('name', fileName);

    const stats = fs.statSync(filePath);
    console.log(`⬆️  جاري رفع: ${fileName} (${(stats.size / 1048576).toFixed(2)} MB)...`);

    const fileStream = fs.createReadStream(filePath);
    const req = https.request(
      {
        hostname: uploadUrl.hostname,
        path: uploadUrl.pathname + uploadUrl.search,
        method: 'POST',
        headers: {
          'User-Agent': 'Labryo-ThinClient-Publisher',
          Authorization: `token ${token}`,
          'Content-Type': 'application/octet-stream',
          'Content-Length': stats.size,
          Accept: 'application/vnd.github.v3+json',
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            const parsed = data ? JSON.parse(data) : null;
            if (res.statusCode >= 200 && res.statusCode < 300) {
              console.log(`✅ اكتمل رفع ${fileName} بنجاح [HTTP ${res.statusCode}]`);
              resolve(parsed);
            } else {
              reject(new Error(`Upload ${fileName} failed [HTTP ${res.statusCode}]: ${JSON.stringify(parsed)}`));
            }
          } catch (e) {
            reject(e);
          }
        });
      }
    );

    req.on('error', reject);
    let uploaded = 0;
    let lastPct = 0;
    fileStream.on('data', (chunk) => {
      uploaded += chunk.length;
      const pct = stats.size > 0 ? Math.floor((uploaded / stats.size) * 100) : 100;
      if (pct >= lastPct + 25 || pct === 100) {
        console.log(`   • ${fileName}: ${pct}% (${(uploaded / 1048576).toFixed(1)} MB)`);
        lastPct = pct;
      }
    });
    fileStream.pipe(req);
  });
}

async function main() {
  const args = process.argv.slice(2);
  const forceReplace = args.includes('--force');
  const versionArg = args.find((a) => a.startsWith('--version='));
  const version = (versionArg ? versionArg.slice('--version='.length) : desktopPkg.version || '2.5.4')
    .trim()
    .replace(/^v/i, '');
  const tag = `v${version}`;

  const inspected = inspectThinClientBuilds(version, tag);
  if (!inspected || inspected.artifacts.length === 0) {
    throw new Error(`لم يتم العثور على ملفات العميل الفرعي للإصدار ${version} في apps/desktop/dist-client.`);
  }

  const token = resolveGhToken();
  if (!token) {
    throw new Error('لم يتم العثور على GH_TOKEN في ملف .env أو متغيرات البيئة.');
  }

  console.log(`\n==============================================================`);
  console.log(`🚀 رفع نسخ الأجهزة الفرعية (Thin Client) بشكل مستقل إلى ${OWNER}/${REPO} (${tag})`);
  console.log(`==============================================================`);

  const releaseRes = await apiRequest(token, `/repos/${OWNER}/${REPO}/releases/tags/${tag}`);
  if (releaseRes.status !== 200 || !releaseRes.data?.id) {
    throw new Error(`تعذر العثور على الإصدار ${tag} على GitHub (HTTP ${releaseRes.status}).`);
  }
  const release = releaseRes.data;

  const uploadItems = [];
  for (const art of inspected.artifacts) {
    uploadItems.push({ localFile: art.exePath, remoteName: art.remoteName, downloadUrl: art.downloadUrl });
    if (art.sha256Path && fs.existsSync(art.sha256Path)) {
      uploadItems.push({ localFile: art.sha256Path, remoteName: `${art.remoteName}.sha256` });
    }
  }

  for (const item of uploadItems) {
    const stats = fs.statSync(item.localFile);
    const maxRetries = 4;
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      try {
        const latestRel = await apiRequest(token, `/repos/${OWNER}/${REPO}/releases/${release.id}`);
        const assets = latestRel.data?.assets || [];
        const existing = assets.find((a) => a.name === item.remoteName);
        if (existing) {
          if (existing.size === stats.size && existing.state === 'uploaded' && !forceReplace) {
            console.log(`✓ الأصل ${item.remoteName} موجود بالفعل وبنفس الحجم (${(stats.size / 1048576).toFixed(2)} MB).`);
            break;
          }
          console.log(`🗑️  حذف النسخة السابقة من ${item.remoteName} (ID: ${existing.id})...`);
          await apiRequest(token, `/repos/${OWNER}/${REPO}/releases/assets/${existing.id}`, 'DELETE');
          await new Promise((r) => setTimeout(r, 1500));
        }
        await uploadAsset(token, release.upload_url, item.localFile, item.remoteName);
        break;
      } catch (err) {
        console.warn(`⚠️ محاولة ${attempt}/${maxRetries} لرفع ${item.remoteName} فشلت: ${err.message}`);
        if (attempt === maxRetries) throw err;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  console.log(`\n==============================================================`);
  console.log(`🎉 تم رفع نسخ الأجهزة الفرعية على GitHub بنجاح!`);
  for (const art of inspected.artifacts) {
    console.log(`📥 [${art.key}] (${(art.sizeBytes / 1048576).toFixed(2)} MB):`);
    console.log(`   ${art.downloadUrl}`);
    console.log(`   SHA-256: ${art.sha256}`);
  }
  console.log(`==============================================================\n`);
}

main().catch((err) => {
  console.error('❌ فشل رفع نسخ الأجهزة الفرعية:', err && err.message ? err.message : err);
  process.exit(1);
});
