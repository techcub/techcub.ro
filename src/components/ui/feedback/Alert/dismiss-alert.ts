function initAlerts() {
  document.querySelectorAll('[data-dismiss-alert]').forEach((button) => {
    button.addEventListener('click', () => {
      const alert = button.closest('[data-alert]');
      if (alert) {
        alert.classList.add('opacity-0', 'scale-[0.98]');
        setTimeout(() => alert.remove(), 150);
      }
    });
  });
}

initAlerts();
document.addEventListener('astro:page-load', initAlerts);
