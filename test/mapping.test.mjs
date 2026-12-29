import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  parseSshHost,
  normalizeRemotePath,
  computeRelativePath,
  matchMapping,
  parseSmbUrl,
  findMountedSmbVolume,
  isExtensionAllowed,
  resolveAppForFile,
} = require('../src/mapping.js');
const { resolveSafeTarget } = require('../src/native.js');

test('parseSshHost extracts host and handles URL encoding', () => {
  assert.equal(parseSshHost('ssh-remote+windows'), 'windows');
  assert.equal(parseSshHost('SSH-REMOTE+my%20box'), 'my box');
  assert.equal(parseSshHost('wsl+Ubuntu'), null);
  assert.equal(parseSshHost(''), null);
});

test('normalizeRemotePath handles Windows and POSIX paths', () => {
  assert.deepEqual(normalizeRemotePath('D:\\Courses\\OS\\'), {
    path: '/d:/Courses/OS',
    caseInsensitive: true,
  });
  assert.deepEqual(normalizeRemotePath('/D:/Courses/OS'), {
    path: '/d:/Courses/OS',
    caseInsensitive: true,
  });
  assert.deepEqual(normalizeRemotePath('/home/alice/docs/'), {
    path: '/home/alice/docs',
    caseInsensitive: false,
  });
});

test('computeRelativePath matches nested paths and rejects traversal', () => {
  assert.equal(
    computeRelativePath('/d:/Courses/OS/report.docx', 'D:\\courses'),
    'OS/report.docx'
  );
  assert.equal(computeRelativePath('/d:/Courses', 'D:/courses'), '');
  assert.equal(computeRelativePath('/d:/CoursesExtra/a.docx', 'D:/Courses'), null);
  assert.throws(() => computeRelativePath('/d:/Courses/../secret.txt', 'D:/Courses'));
  assert.throws(() => computeRelativePath('/d:/Courses/a\x00b.txt', 'D:/Courses'));
});

test('matchMapping prefers exact host over wildcard and longest remotePath', () => {
  const mappings = [
    { remoteHost: '*', remotePath: 'D:/Courses', localPath: '/Volumes/Wildcard' },
    { remoteHost: 'windows', remotePath: 'D:/Courses', localPath: '/Volumes/Courses' },
    { remoteHost: 'windows', remotePath: 'D:/Courses/OS', localPath: '/Volumes/OS' },
  ];
  const uri = {
    scheme: 'vscode-remote',
    authority: 'ssh-remote+windows',
    path: '/d:/Courses/OS/lab1.docx',
  };
  const m = matchMapping(uri, mappings);
  assert.equal(m.mapping.localPath, '/Volumes/OS');
  assert.equal(m.relativePath, 'lab1.docx');
});

test('parseSmbUrl validates scheme and parses host + encoded share', () => {
  const info = parseSmbUrl('smb://DOMAIN;user@192.0.2.10/%E5%85%B1%E4%BA%AB%E6%96%87%E6%A1%A3');
  assert.equal(info.server, '192.0.2.10');
  assert.equal(info.share, '共享文档');
  assert.throws(() => parseSmbUrl('https://example.com/share'));
  assert.throws(() => parseSmbUrl('smb://server-only'));
});

test('findMountedSmbVolume matches macOS mount output including numbered volumes', () => {
  const mountOut = [
    '//alice@192.0.2.10/Other on /Volumes/Other (smbfs, nodev, nosuid, mounted by alice)',
    '//WORKGROUP;alice@192.0.2.10/%E5%85%B1%E4%BA%AB%E6%96%87%E6%A1%A3 on /Volumes/共享文档-1 (smbfs, nodev, nosuid, mounted by alice)',
  ].join('\n');
  const smbInfo = parseSmbUrl('smb://alice@192.0.2.10/%E5%85%B1%E4%BA%AB%E6%96%87%E6%A1%A3');
  assert.equal(findMountedSmbVolume(mountOut, smbInfo, '/Volumes/共享文档'), '/Volumes/共享文档-1');
});

test('isExtensionAllowed and resolveAppForFile follow precedence', () => {
  const mapping = { app: '/Applications/Default.app', extensions: ['.docx', 'xlsx'] };
  assert.equal(isExtensionAllowed('a/b.DOCX', mapping), true);
  assert.equal(isExtensionAllowed('a/b.xlsx', mapping), true);
  assert.equal(isExtensionAllowed('a/b.pdf', mapping), false);

  const overrides = { '.docx': '/Applications/wpsoffice.app' };
  assert.equal(resolveAppForFile('a.docx', mapping, overrides), '/Applications/wpsoffice.app');
  assert.equal(resolveAppForFile('a.xlsx', mapping, overrides), '/Applications/Default.app');
  assert.equal(resolveAppForFile('a.docx', mapping, overrides, ''), '');
});

test('resolveSafeTarget blocks symlink escape outside mount root', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'rnb-test-'));
  const mountRoot = path.join(tmp, 'mount');
  const outside = path.join(tmp, 'outside.txt');
  await fs.mkdir(mountRoot);
  await fs.writeFile(path.join(mountRoot, 'ok.txt'), 'ok');
  await fs.writeFile(outside, 'secret');
  await fs.symlink(outside, path.join(mountRoot, 'escape.txt'));

  try {
    const okPath = await resolveSafeTarget(mountRoot, 'ok.txt');
    assert.ok(okPath.endsWith('ok.txt'));
    await assert.rejects(
      () => resolveSafeTarget(mountRoot, 'escape.txt'),
      /escapes the configured mount directory/
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
