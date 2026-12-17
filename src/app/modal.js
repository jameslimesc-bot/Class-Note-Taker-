// The shared modal dialog.
import { $$, S, els } from '../main.js';

// ---------- Modal helpers ----------

export function openModal(html, { wide = false } = {}) {
  modalCleanup();
  els.modalBody.innerHTML = html;
  els.modal.classList.toggle('wide', wide);
  if (!els.modal.open) els.modal.showModal();
  $$('[data-close]', els.modalBody).forEach((b) => (b.onclick = closeModal));
}
export function modalCleanup() {
  if (S.reviewKeyHandler) {
    document.removeEventListener('keydown', S.reviewKeyHandler);
    S.reviewKeyHandler = null;
  }
}
export function closeModal() {
  modalCleanup();
  if (els.modal.open) els.modal.close();
  els.modalBody.innerHTML = '';
}
