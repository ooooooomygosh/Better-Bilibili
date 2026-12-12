/* The current value remains selectable and readable as one text string. The
 * previous digit is a decorative pseudo-element, never part of the DOM value. */
(function (ui) {
  'use strict';
  const values = new WeakMap();
  ui.effects.numerals = (node, value, ...labels) => {
    const text = labels.length ? [value, ...labels].map(String) : [String(value)];
    const previous = values.get(node);
    if (previous && previous.length === text.length && text.every((item, i) => previous[i] === item)) return;
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < text.length; ++i) {
      const part = text[i];
      if (i % 2) {
        const unit = document.createElement('small');
        unit.textContent = part;
        fragment.append(unit);
        continue;
      }
      const last = previous?.[i];
      if (!last || last === part || ui.reduced.matches || document.hidden) {
        fragment.append(part);
        continue;
      }
      const down = parseFloat(part) < parseFloat(last);
      for (let j = 0; j < part.length; ++j) {
        const d = part[j], old = last[j + last.length - part.length];
        if (d === old || !/\d/.test(d) || !/\d/.test(old || '')) {
          fragment.append(d);
          continue;
        }
        const reel = document.createElement('span'), digit = document.createElement('span');
        reel.className = down ? 'reel down' : 'reel';
        digit.dataset.was = old;
        digit.textContent = d;
        reel.append(digit);
        fragment.append(reel);
      }
    }
    values.set(node, text);
    node.replaceChildren(fragment);
  };
})(globalThis.__BTR_UI__);
