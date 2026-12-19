#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return null;
  return process.argv[idx + 1];
}

function walkDir(dir, baseDir = dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(fullPath, baseDir, results);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, fullPath).split(path.sep).join('/');
      results.push({ fullPath, urlPath: `/${rel}` });
    }
  }
  return results;
}

function hashAsset(bytes, extWithoutDot) {
  const b64 = bytes.toString('base64');
  return crypto
    .createHash('sha256')
    .update(b64 + extWithoutDot)
    .digest('hex')
    .slice(0, 32);
}

function buildManifest(distDir) {
  const absDir = path.resolve(distDir);
  const files = walkDir(absDir).sort((a, b) => a.urlPath.localeCompare(b.urlPath));
  const manifest = {};
  const byHash = new Map();

  for (const { fullPath, urlPath } of files) {
    const bytes = fs.readFileSync(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    const extWithoutDot = ext.startsWith('.') ? ext.slice(1) : ext;
    const hash = hashAsset(bytes, extWithoutDot);
    manifest[urlPath] = {
      hash,
      size: bytes.length,
    };
    byHash.set(hash, {
      fullPath,
      urlPath,
      mimeType: MIME_TYPES[ext] || 'application/octet-stream',
      base64: bytes.toString('base64'),
    });
  }

  return { manifest, byHash };
}

async function uploadBuckets(distDir, accountId, uploadJwt, bucketsJson) {
  const buckets = JSON.parse(bucketsJson);
  if (!Array.isArray(buckets)) {
    throw new Error('--buckets must be a JSON array of hash arrays');
  }
  if (buckets.length === 0) {
    process.stdout.write(JSON.stringify({ jwt: uploadJwt }, null, 2) + '\n');
    return;
  }

  const { byHash } = buildManifest(distDir);
  let completionJwt = uploadJwt;

  for (let i = 0; i < buckets.length; i++) {
    const bucket = buckets[i];
    const formData = new FormData();

    for (const hash of bucket) {
      const asset = byHash.get(hash);
      if (!asset) {
        throw new Error(`Asset hash ${hash} referenced in bucket ${i} not found in ${distDir}`);
      }
      formData.append(hash, new Blob([asset.base64], { type: asset.mimeType }), hash);
    }

    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/assets/upload?base64=true`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${uploadJwt}`,
      },
      body: formData,
    });

    const data = await res.json();
    if (!res.ok || !data?.success) {
      throw new Error(
        `Bucket ${i + 1}/${buckets.length} upload failed (HTTP ${res.status}): ${JSON.stringify(data)}`
      );
    }

    if (data?.result?.jwt) {
      completionJwt = data.result.jwt;
    }
  }

  process.stdout.write(JSON.stringify({ jwt: completionJwt }, null, 2) + '\n');
}

async function main() {
  const manifestDir = getArg('--manifest');
  if (manifestDir) {
    const { manifest } = buildManifest(manifestDir);
    process.stdout.write(JSON.stringify(manifest, null, 2) + '\n');
    return;
  }

  const uploadDir = getArg('--upload');
  if (uploadDir) {
    const accountId = getArg('--account');
    const jwt = getArg('--jwt');
    const bucketsJson = getArg('--buckets');
    if (!accountId || !jwt || !bucketsJson) {
      throw new Error('Usage: --upload <dir> --account <accountId> --jwt <uploadJwt> --buckets <json>');
    }
    await uploadBuckets(uploadDir, accountId, jwt, bucketsJson);
    return;
  }

  process.stderr.write(
    'Usage:\n' +
      '  node scripts/cf-deploy-helper.mjs --manifest <dir>\n' +
      '  node scripts/cf-deploy-helper.mjs --upload <dir> --account <accountId> --jwt <uploadJwt> --buckets <json>\n'
  );
  process.exit(1);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
