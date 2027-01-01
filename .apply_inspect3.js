(() => {
  const q = (s) => document.querySelector(s);
  const out = {};
  out.countryOuter = q('#country')?.closest('.select__control, [class*=select]')?.outerHTML?.replace(/\s+/g,' ').slice(0, 500) || q('#country')?.outerHTML?.slice(0,300);
  out.phone = q('#phone')?.value || '';
  // open listboxes visible
  out.listboxes = Array.from(document.querySelectorAll('[role=listbox]')).map(lb => ({ id: lb.id, text: (lb.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 250) }));
  // hidden selected values via visible single-value elements
  out.selectValues = Array.from(document.querySelectorAll('[class*=select__single-value], [class*=singleValue]')).map(e => (e.innerText || '').trim().slice(0, 80));
  return JSON.stringify(out);
})()
