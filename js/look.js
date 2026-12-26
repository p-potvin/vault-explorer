// js/look.js: the app's look. 'redesign' is the VaultWares Redesign, dark; 'vaultnoir' is vaultnoir's light theme.
// Both give values to the same --vwr-* names (css/look-vaultnoir.css), switched by <html data-look>.
// Loaded in <head> without defer, and main.js passes the saved look in the address, so the first paint has it.

window.LOOKS = ['redesign', 'vaultnoir'];

window.applyLook = function (look) {
    document.documentElement.dataset.look = window.LOOKS.includes(look) ? look : window.LOOKS[0];
};

window.applyLook(new URLSearchParams(window.location.search).get('look'));
