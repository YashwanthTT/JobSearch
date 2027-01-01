(() => {
  const out = { files: [], selects: [], combos: [], inputs: [] };
  document.querySelectorAll('input[type=file]').forEach((el, i) => out.files.push({ i, name: el.name, id: el.id, accept: el.accept, mul: el.multiple }));
  document.querySelectorAll('select').forEach((el) => out.selects.push({ name: el.name, id: el.id, required: el.required, value: el.value, options: Array.from(el.options || []).map(o => o.textContent.trim()).slice(0, 12), label: (document.querySelector('label[for="' + el.id + '"]') || {}).innerText || '' }));
  document.querySelectorAll('input,textarea').forEach((el) => { if (el.type !== 'file' && el.type !== 'hidden' && !el.name.match(/g-recaptcha/)) out.inputs.push({ tag: el.tagName, type: el.type, name: el.name, id: el.id, required: el.required, value: el.value, ph: el.placeholder || '' }); });
  // custom comboboxes (role=combobox)
  document.querySelectorAll('[role=combobox]').forEach((el, i) => { const wrap = el.closest('div'); out.combos.push({ i, label: el.getAttribute('aria-label') || el.innerText.trim().slice(0,60), expanded: el.getAttribute('aria-expanded'), id: el.id }); });
  return JSON.stringify(out);
})()
