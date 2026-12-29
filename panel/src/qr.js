// QR code en SVG, généré dans le navigateur (aucun service externe)
import qrcode from 'qrcode-generator';

// Texte → balise <svg> : correction « M », marge de 4 modules (zone calme), noir sur blanc dans les deux thèmes,
// taille fixée par le CSS
export function qrSvg(text) {
  const qr = qrcode(0, 'M'); // 0 : version choisie selon la longueur du texte
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
}
