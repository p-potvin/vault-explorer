// A build stamps build-info.json and leaves package.json alone (a rewritten version line used to block every pull).
const assert = require('assert').strict;
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkgPath = path.join(root, 'package.json');
const infoPath = path.join(root, 'build-info.json');
const pkg = fs.readFileSync(pkgPath, 'utf8');
const had = fs.existsSync(infoPath) ? fs.readFileSync(infoPath, 'utf8') : null;
try {
    const version = require('../scripts/build-installer.cjs').buildVersion();
    const info = require('../scripts/stamp-build').stampBuild();
    assert.equal(fs.readFileSync(pkgPath, 'utf8'), pkg, 'package.json untouched');
    assert.equal(info.version, version, 'the version the build gets');
    assert.deepEqual(JSON.parse(fs.readFileSync(infoPath, 'utf8')), info);
    assert.equal(JSON.parse(pkg).scripts.predist, 'node scripts/stamp-build.js');
    console.log('✓ [PASS] a build stamps build-info.json and leaves package.json alone');
} finally {
    if (had === null) fs.unlinkSync(infoPath); else fs.writeFileSync(infoPath, had);
}
