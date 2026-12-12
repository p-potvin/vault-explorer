// crypto.js — opens `.enc` files made by the old "Encrypt File" action.
//
// Encrypting was removed on Sat 12 Dec 2026: it used AES-256-CBC with no integrity check, a weak key derivation
// (scrypt N=1024), read whole files into memory and deleted the original. Its replacement is the ML-KEM work on the
// roadmap. Decrypting stays so files encrypted before then can still be opened.
//
// File layout: salt (16 bytes) | IV (16 bytes) | AES-256-CBC ciphertext. CBC has no integrity check, so a wrong
// password can, rarely, pass the padding check and produce garbage. The `.enc` file is therefore kept after
// decrypting, and an existing file at the output path is never overwritten.
const fs = require('fs');
const crypto = require('crypto');

function registerCryptoHandlers(ipcMain) {
    ipcMain.handle('decrypt-files', async (event, { paths, password }) => {
        console.log(`[main:crypto] Decrypting ${paths.length} files`);
        try {
            let successCount = 0;
            for (const filePath of paths) {
                if (!fs.existsSync(filePath) || !filePath.endsWith('.enc')) continue;

                const outputDecPath = filePath.substring(0, filePath.length - 4);
                if (fs.existsSync(outputDecPath)) {
                    console.warn(`[main:crypto] Skipped, a file is already at ${outputDecPath}`);
                    continue;
                }

                const fileData = fs.readFileSync(filePath);
                if (fileData.length < 32) continue;

                const salt = fileData.subarray(0, 16);
                const iv = fileData.subarray(16, 32);
                const encryptedData = fileData.subarray(32);

                const key = crypto.scryptSync(password, salt, 32, { N: 1024, r: 8, p: 1 });
                const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);

                let decrypted;
                try {
                    decrypted = Buffer.concat([decipher.update(encryptedData), decipher.final()]);
                } catch (err) {
                    continue;
                }

                // One file that can't be written (permissions, disk full) must not stop the rest of the batch.
                try {
                    fs.writeFileSync(outputDecPath, decrypted, { flag: 'wx' });
                    successCount++;
                } catch (err) {
                    console.warn(`[main:crypto] Could not write ${outputDecPath}: ${err.message}`);
                }
            }
            return { success: successCount === paths.length, count: successCount };
        } catch (e) {
            console.error(`[main:crypto] Decryption failed: ${e.message}`);
            return { success: false, error: e.message };
        }
    });
}

module.exports = { registerCryptoHandlers };
