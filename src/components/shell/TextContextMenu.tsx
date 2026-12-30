import { useEffect, useRef, useState } from 'react';
import {
  ClipboardPasteRegular,
  CopyRegular,
  CutRegular,
  SelectAllOnRegular,
} from '@fluentui/react-icons';

type TextMenuState = {
  x: number;
  y: number;
  target: HTMLElement;
  editable: HTMLInputElement | HTMLTextAreaElement | HTMLElement | null;
  canEdit: boolean;
  isPassword: boolean;
  selectedText: string;
};

function replaceInputSelection(
  el: HTMLInputElement | HTMLTextAreaElement,
  text: string
) {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, next);
  else el.value = next;
  const caret = start + text.length;
  try {
    el.setSelectionRange(caret, caret);
  } catch {
    // Algunos tipos de campo no admiten selección programática.
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Menú contextual propio: solo aparece sobre texto seleccionado o formularios. */
export function TextContextMenu() {
  const [menu, setMenu] = useState<TextMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const close = () => setMenu(null);
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;
      const editable = target.closest(
        'input, textarea, [contenteditable="true"]'
      ) as TextMenuState['editable'];
      const selectionText = window.getSelection()?.toString() ?? '';
      if (!editable && !selectionText.trim()) {
        // Fuera de texto/formularios no se muestra ningún menú contextual.
        e.preventDefault();
        setMenu(null);
        return;
      }
      e.preventDefault();
      let canEdit = false;
      let isPassword = false;
      let selectedText = selectionText;
      if (editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) {
        isPassword = editable instanceof HTMLInputElement && editable.type === 'password';
        const textLike =
          editable instanceof HTMLTextAreaElement ||
          ['text', 'search', 'url', 'tel', 'email', 'password', 'number', ''].includes(
            editable.type
          );
        canEdit = textLike && !editable.disabled && !editable.readOnly;
        const start = editable.selectionStart;
        const end = editable.selectionEnd;
        if (start != null && end != null && end > start) {
          selectedText = editable.value.slice(start, end);
        } else if (document.activeElement === editable) {
          selectedText = '';
        }
      } else if (editable) {
        canEdit = true;
      }
      setMenu({
        x: Math.min(e.clientX, window.innerWidth - 216),
        y: Math.min(e.clientY, window.innerHeight - 196),
        target,
        editable,
        canEdit,
        isPassword,
        selectedText,
      });
    };
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    document.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      document.removeEventListener('scroll', close, true);
    };
  }, []);

  if (!menu) return null;
  const hasSelection = menu.selectedText.length > 0;

  const doCopy = async () => {
    try {
      await navigator.clipboard.writeText(menu.selectedText);
    } catch {
      document.execCommand('copy');
    }
    setMenu(null);
  };
  const doCut = async () => {
    await doCopy();
    if (menu.editable instanceof HTMLInputElement || menu.editable instanceof HTMLTextAreaElement) {
      menu.editable.focus();
      replaceInputSelection(menu.editable, '');
    } else if (menu.editable) {
      menu.editable.focus();
      document.execCommand('delete');
    }
  };
  const doPaste = async () => {
    setMenu(null);
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      return;
    }
    if (!text) return;
    if (menu.editable instanceof HTMLInputElement || menu.editable instanceof HTMLTextAreaElement) {
      menu.editable.focus();
      replaceInputSelection(menu.editable, text);
    } else if (menu.editable) {
      menu.editable.focus();
      document.execCommand('insertText', false, text);
    }
  };
  const doSelectAll = () => {
    setMenu(null);
    if (menu.editable instanceof HTMLInputElement || menu.editable instanceof HTMLTextAreaElement) {
      menu.editable.focus();
      menu.editable.select();
      return;
    }
    // Texto suelto: seleccionar el bloque de texto más cercano, no toda la ventana.
    let node: HTMLElement | null = menu.editable ?? menu.target;
    while (
      node?.parentElement &&
      (node.parentElement.textContent?.length ?? 0) <= 1000 &&
      node.parentElement !== document.body
    ) {
      node = node.parentElement;
    }
    if (node) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  };

  const item = (
    label: string,
    icon: React.ReactElement,
    onClick: () => void,
    disabled: boolean
  ) => (
    <button
      type="button"
      role="menuitem"
      className="gestiarh-context-menu-item"
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Menú de texto"
      className="gestiarh-context-menu"
      style={{ left: Math.max(4, menu.x), top: Math.max(4, menu.y) }}
    >
      {item('Copiar', <CopyRegular fontSize={16} />, doCopy, !hasSelection || menu.isPassword)}
      {item('Cortar', <CutRegular fontSize={16} />, doCut, !hasSelection || !menu.canEdit || menu.isPassword)}
      {item('Pegar', <ClipboardPasteRegular fontSize={16} />, doPaste, !menu.canEdit)}
      <div className="gestiarh-context-menu-sep" />
      {item('Seleccionar todo', <SelectAllOnRegular fontSize={16} />, doSelectAll, false)}
    </div>
  );
}
