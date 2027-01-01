(() => {
  const out = {};
  const q = (s) => document.querySelector(s);
  const txt = (el) => el ? (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() : null;
  out.phoneCountryBtn = txt(q('.iti__selected-country')) || txt(q('[aria-label*="country" i]'));
  out.itiHtml = (q('.iti') ? q('.iti').outerHTML.replace(/\s+/g, ' ').slice(0, 700) : null);
  out.checkboxes = Array.from(document.querySelectorAll('input[type=checkbox]')).map(cb => ({ id: cb.id, value: cb.value, label: txt(document.querySelector('label[for="' + cb.id + '"]')) || txt(cb.closest('label')) || (cb.parentElement ? txt(cb.parentElement) : '') }));
  out.comboTexts = Array.from(document.querySelectorAll('[role=combobox]')).map(el => ({ id: el.id, text: txt(el), ariaLabel: el.getAttribute('aria-label'), value: el.value || null }));
  // labels for inputs
  out.labels = Array.from(document.querySelectorAll('label')).map(l => ({ for: l.getAttribute('for'), text: txt(l).slice(0, 80) })).filter(x => x.text).slice(0, 30);
  // hidden inputs with names
  out.hidden = Array.from(document.querySelectorAll('input[type=hidden]')).map(i => ({ name: i.name, id: i.id, value: (i.value || '').slice(0, 40) })).slice(0, 15);
  // look for listbox/options currently
  out.options = Array.from(document.querySelectorAll('[role=option]')).map(o => txt(o)).slice(0, 20);
  return JSON.stringify(out);
})()
