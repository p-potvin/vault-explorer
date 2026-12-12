// crypto.ipc.js — registers the decrypt handler for old `.enc` files (src/crypto.js).

const cryptoHandlers = require('../crypto');

function registerCryptoIpc(ipcMain) {
    cryptoHandlers.registerCryptoHandlers(ipcMain);
}

module.exports = {
    registerCryptoIpc
};
