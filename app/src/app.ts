// Weft's client: offline copy and language first, then its sections in their order (main/all.ts).
import './kept-copy.ts'; // first: it asks the device for the copy the window opens from
import './i18n.ts';
import './main/all.ts';
