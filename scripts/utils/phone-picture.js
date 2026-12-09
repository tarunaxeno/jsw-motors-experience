// Art direction: a second image authored after a background image is its phone version.

// the site's phone breakpoint (styles: width < 600px)
export const PHONE_MEDIA = '(max-width: 599px)';

/**
 * Makes `phone` the picture's image under 600px: its phone-width sources (EDS pictures: those
 * without a media query) and its image go first in `picture`, each limited to phones, so a
 * screen downloads only its own image. `phone` is then removed.
 * @param {HTMLPictureElement} picture the image from 600px
 * @param {HTMLPictureElement} phone the image under 600px
 * @returns {boolean} whether it was merged
 */
export default function addPhonePicture(picture, phone) {
  const img = phone?.querySelector('img');
  const src = img?.getAttribute('src');
  if (!picture || !src) return false;
  const sources = [...phone.querySelectorAll('source')]
    .filter((source) => !source.media)
    .map((source) => {
      const copy = source.cloneNode();
      copy.media = PHONE_MEDIA;
      return copy;
    });
  const fallback = document.createElement('source');
  fallback.media = PHONE_MEDIA;
  fallback.srcset = src;
  picture.prepend(...sources, fallback);
  phone.remove();
  return true;
}
