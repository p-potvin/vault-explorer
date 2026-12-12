// Legacy .enc decrypt (Sat, 12 Dec 2026): encrypting was removed; files made by the old action must still open.
// Checks the old layout (salt16 | iv16 | AES-256-CBC, scrypt N=1024), that the .enc copy is kept, that an existing
// file at the output path is never overwritten, and that a wrong password writes nothing.
const assert = require('assert').strict;
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { registerCryptoHandlers } = require('../src/crypto');

// Fixed salt and IV keep the test deterministic: with CBC a wrong password passes the padding check about 1 time
// in 256, so random bytes would make the wrong-password step flaky.
function legacyEncrypt(data, password) {
    const salt = Buffer.alloc(16, 7);
    const iv = Buffer.alloc(16, 9);
    const key = crypto.scryptSync(password, salt, 32, { N: 1024, r: 8, p: 1 });
    const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
    return Buffer.concat([salt, iv, cipher.update(data), cipher.final()]);
}

const handlers = {};
registerCryptoHandlers({ handle: (name, fn) => { handlers[name] = fn; } });
assert.deepEqual(Object.keys(handlers), ['decrypt-files'], 'Only the decrypt handler is registered');

(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vx-legacy-decrypt-'));
    try {
        const plain = Buffer.from('old vault file contents '.repeat(50));
        const enc = path.join(dir, 'note.txt.enc');
        fs.writeFileSync(enc, legacyEncrypt(plain, 'pw'));

        // Wrong password: nothing written, .enc kept.
        let res = await handlers['decrypt-files'](null, { paths: [enc], password: 'not-it' });
        assert.equal(res.count, 0);
        assert.ok(!fs.existsSync(path.join(dir, 'note.txt')), 'A wrong password must not write a file');
        assert.ok(fs.existsSync(enc));

        // Right password: output written, .enc kept.
        res = await handlers['decrypt-files'](null, { paths: [enc], password: 'pw' });
        assert.equal(res.success, true);
        assert.equal(res.count, 1);
        assert.ok(fs.readFileSync(path.join(dir, 'note.txt')).equals(plain));
        assert.ok(fs.existsSync(enc), 'The .enc file must be kept');

        // Existing output: skipped, not overwritten.
        fs.writeFileSync(path.join(dir, 'note.txt'), 'newer copy');
        res = await handlers['decrypt-files'](null, { paths: [enc], password: 'pw' });
        assert.equal(res.count, 0);
        assert.equal(fs.readFileSync(path.join(dir, 'note.txt'), 'utf8'), 'newer copy');

        console.log('✓ [PASS] Legacy .enc decrypt: old format opens, .enc kept, no overwrite, wrong password writes nothing.');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
})().catch((e) => { console.error(e); process.exit(1); });
