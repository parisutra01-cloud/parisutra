let scriptPromise;

export function loadRazorpayScript() {
  if (window.Razorpay) return Promise.resolve(true);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve) => {
    const script = document.createElement('script');
    const timeout = window.setTimeout(() => finish(false), 15000);
    function finish(loaded) {
      window.clearTimeout(timeout);
      script.onload = null;
      script.onerror = null;
      if (!loaded) {
        script.remove();
        scriptPromise = undefined;
      }
      resolve(loaded);
    }
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => finish(Boolean(window.Razorpay));
    script.onerror = () => finish(false);
    document.body.appendChild(script);
  });
  return scriptPromise;
}

export function openRazorpayCheckout({ keyId, amount, currency, orderId, name, email, phone, onSuccess, onDismiss, onFailure }) {
  let verifying = false;
  const rzp = new window.Razorpay({
    key: keyId,
    amount,
    currency,
    name: 'PARISUTRA',
    description: 'Order payment',
    order_id: orderId,
    prefill: { name, email, contact: phone },
    theme: { color: '#6B1E2E' },
    retry: { enabled: false },
    modal: { ondismiss: () => { if (!verifying) onDismiss?.(); } },
    handler: (response) => {
      verifying = true;
      onSuccess(response);
    },
  });
  rzp.on('payment.failed', (response) => {
    rzp.close();
    onFailure?.(response.error?.description || 'Payment failed. Please try again.');
  });
  rzp.open();
}
