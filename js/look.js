// js/look.js: the app's look. 'redesign' is the VaultWares Redesign, dark; 'vaultnoir' is vaultnoir's light theme.
// Both give values to the same --vwr-* names (css/look-vaultnoir.css), switched by <html data-look>.
// Loaded in <head> without defer, and main.js passes the saved look in the address, so the first paint has it.

window.LOOKS = ['redesign', 'vaultnoir'];
window.ACCENTS = ['red', 'sky', 'violet', 'pink', 'amber']; // vaultnoir's; the Redesign has its own colour

window.applyLook = function (look, accent) {
    const root = document.documentElement.dataset;
    root.look = window.LOOKS.includes(look) ? look : window.LOOKS[0];
    root.accent = window.ACCENTS.includes(accent) ? accent : window.ACCENTS[0];
};

{
    const saved = new URLSearchParams(window.location.search);
    window.applyLook(saved.get('look'), saved.get('accent'));
}
