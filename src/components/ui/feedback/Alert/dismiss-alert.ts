function dismissAlert(this: Element) {
  const alert = this.closest('[data-alert]');
  if (alert) {
    alert.classList.add('opacity-0', 'scale-[0.98]');
    setTimeout(() => alert.remove(), 150);
  }
}

function initAlerts() {
  // A stable callback lets EventTarget deduplicate bindings on retained buttons.
  document.querySelectorAll('[data-dismiss-alert]').forEach((button) => {
    button.addEventListener('click', dismissAlert);
  });
}

initAlerts();
document.addEventListener('astro:page-load', initAlerts);

export {};
