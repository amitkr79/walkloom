import type { MediaConfig } from '@walkloom/core';
import { el } from '../dom';

/**
 * Renders step media. Lottie renders a mount point (`data-lottie-src`) for the
 * host app's player, so the SDK stays free of a Lottie dependency.
 */
export function renderMedia(media: MediaConfig, className: string): HTMLElement {
  const wrapper = el('div', className);
  const size = (node: HTMLElement) => {
    if (media.width) node.style.width = `${media.width}px`;
    if (media.height) node.style.height = `${media.height}px`;
  };

  switch (media.type) {
    case 'video': {
      const video = el('video', undefined, { src: media.src, playsinline: '', controls: '' });
      if (media.thumbnail) video.poster = media.thumbnail;
      if (media.autoplay) {
        video.autoplay = true;
        video.muted = true; // browsers block unmuted autoplay
        video.loop = true;
      }
      size(video);
      wrapper.appendChild(video);
      break;
    }
    case 'lottie': {
      const mount = el('div', undefined, {
        'data-lottie-src': media.src,
        role: 'img',
        'aria-label': media.alt ?? '',
      });
      size(mount);
      wrapper.appendChild(mount);
      break;
    }
    default: {
      const img = el('img', undefined, {
        src: media.src,
        alt: media.alt ?? '',
        loading: 'lazy',
        decoding: 'async',
      });
      size(img);
      wrapper.appendChild(img);
    }
  }
  return wrapper;
}
