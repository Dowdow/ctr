import { nextTick } from 'vue';

// navigator.clipboard only exists on https or localhost: fall back to a temporary text field
export function copyText(text: string) {
  const fallback = () => {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  };
  return (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).catch(fallback);
}

export async function focusLater(id: string) {
  await nextTick();
  document.getElementById(id)?.focus();
}
