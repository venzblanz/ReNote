
// Password visibility toggles
document.querySelectorAll(".toggle-pw").forEach((btn) => {
  const target = document.getElementById(btn.dataset.target);
  if (!target) return;
  btn.addEventListener("click", () => {
    const isPassword = target.type === "password";
    target.type = isPassword ? "text" : "password";
    btn.setAttribute("aria-pressed", isPassword);
    btn.setAttribute("aria-label", isPassword ? "Hide password" : "Show password");
  });
});

const pw1 = document.getElementById("id_password1");
const pw2 = document.getElementById("id_password2");
const strengthBar = document.querySelector(".strength-bar span");
const strengthLabel = document.getElementById("strengthLabel");
const matchHint = document.getElementById("matchHint");

const levels = [
  { min: 0, width: "8%",   color: "#D9857B", label: "Too short" },
  { min: 1, width: "35%",  color: "#D9857B", label: "Weak" },
  { min: 2, width: "60%",  color: "#C9A66B", label: "Getting there" },
  { min: 3, width: "82%",  color: "#8FB79A", label: "Good" },
  { min: 4, width: "100%", color: "#68D391", label: "Strong" },
];

function scorePassword(value) {
  let score = 0;
  if (value.length >= 8) score++;
  if (value.length >= 12) score++;
  if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score++;
  if (/[0-9]/.test(value)) score++;
  if (/[^A-Za-z0-9]/.test(value)) score++;
  return value.length === 0 ? -1 : Math.min(score, 4);
}

if (pw1 && strengthBar && strengthLabel) {
  pw1.addEventListener("input", () => {
    const score = scorePassword(pw1.value);
    if (score === -1) {
      strengthBar.style.transform = "scaleX(0)";
      strengthLabel.textContent = "\u00A0";
    } else {
      const level = levels[score];
      strengthBar.style.transform = `scaleX(${parseInt(level.width, 10) / 100})`;
      strengthBar.style.background = level.color;
      strengthLabel.textContent = level.label;
    }
    checkMatch();
  });
}

function checkMatch() {
  if (!matchHint || !pw2) return;
  if (!pw2.value) {
    matchHint.textContent = "\u00A0";
    matchHint.className = "field-hint";
    return;
  }
  const matches = pw1.value === pw2.value;
  matchHint.textContent = matches ? "Passwords match" : "Passwords do not match";
  matchHint.className = "field-hint " + (matches ? "ok" : "bad");
}

if (pw2) {
  pw2.addEventListener("input", checkMatch);
}

const form = document.getElementById("registerForm") || document.querySelector(".auth-card form");
const card = document.querySelector(".auth-card");
const usernameInput = document.getElementById("id_username");
const emailInput = document.getElementById("id_email");
const termsInput = document.getElementById("id_terms") || (form ? form.querySelector('input[name="terms"]') : null);
const submitBtn = document.getElementById("submitBtn");

const usernameError = document.getElementById("usernameError");
const emailError = document.getElementById("emailError");
const pw1Error = document.getElementById("password1Error");
const pw2Error = document.getElementById("password2Error");
const termsError = document.getElementById("termsError");
const clientErrorAlert = document.getElementById("clientErrorAlert");

function setFieldError(input, errorEl, msg) {
  if (input) input.classList.add("invalid");
  if (errorEl) {
    errorEl.textContent = msg;
    errorEl.style.display = "block";
  }
}

function clearFieldError(input, errorEl) {
  if (input) input.classList.remove("invalid");
  if (errorEl) {
    errorEl.textContent = "";
    errorEl.style.display = "none";
  }
}

if (usernameInput) {
  usernameInput.addEventListener("input", () => {
    clearFieldError(usernameInput, usernameError);
    if (clientErrorAlert) clientErrorAlert.style.display = "none";
  });
}

if (emailInput) {
  emailInput.addEventListener("input", () => {
    clearFieldError(emailInput, emailError);
    if (clientErrorAlert) clientErrorAlert.style.display = "none";
  });
}

if (pw1) {
  pw1.addEventListener("input", () => {
    clearFieldError(pw1, pw1Error);
    if (clientErrorAlert) clientErrorAlert.style.display = "none";
  });
}

if (pw2) {
  pw2.addEventListener("input", () => {
    clearFieldError(pw2, pw2Error);
    if (clientErrorAlert) clientErrorAlert.style.display = "none";
  });
}

if (termsInput) {
  termsInput.addEventListener("change", () => {
    clearFieldError(null, termsError);
    if (clientErrorAlert) clientErrorAlert.style.display = "none";
  });
}

if (form) {
  form.addEventListener("submit", (e) => {
    let hasError = false;
    let firstErrorField = null;

    // Validate username
    const usernameVal = usernameInput ? usernameInput.value.trim() : "";
    if (!usernameVal) {
      setFieldError(usernameInput, usernameError, "Please choose a username.");
      hasError = true;
      if (!firstErrorField) firstErrorField = usernameInput;
    } else if (usernameVal.length < 3) {
      setFieldError(usernameInput, usernameError, "Username must be at least 3 characters.");
      hasError = true;
      if (!firstErrorField) firstErrorField = usernameInput;
    } else {
      clearFieldError(usernameInput, usernameError);
    }

    // Validate email
    const emailVal = emailInput ? emailInput.value.trim() : "";
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailVal) {
      setFieldError(emailInput, emailError, "Please enter your email address.");
      hasError = true;
      if (!firstErrorField) firstErrorField = emailInput;
    } else if (!emailRegex.test(emailVal)) {
      setFieldError(emailInput, emailError, "Please enter a valid email address (e.g. you@example.com).");
      hasError = true;
      if (!firstErrorField) firstErrorField = emailInput;
    } else {
      clearFieldError(emailInput, emailError);
    }

    // Validate password1
    const p1 = pw1 ? pw1.value : "";
    if (!p1) {
      setFieldError(pw1, pw1Error, "Please enter a password.");
      hasError = true;
      if (!firstErrorField) firstErrorField = pw1;
    } else if (p1.length < 8) {
      setFieldError(pw1, pw1Error, "Password must be at least 8 characters long.");
      hasError = true;
      if (!firstErrorField) firstErrorField = pw1;
    } else {
      clearFieldError(pw1, pw1Error);
    }

    // Validate password confirmation
    const p2 = pw2 ? pw2.value : "";
    if (!p2) {
      setFieldError(pw2, pw2Error, "Please confirm your password.");
      hasError = true;
      if (!firstErrorField) firstErrorField = pw2;
    } else if (p1 && p2 && p1 !== p2) {
      setFieldError(pw2, pw2Error, "Passwords do not match.");
      hasError = true;
      if (!firstErrorField) firstErrorField = pw2;
    } else {
      clearFieldError(pw2, pw2Error);
    }

    // Validate terms
    if (termsInput && !termsInput.checked) {
      setFieldError(null, termsError, "You must agree to the Terms of Service and Privacy Policy to register.");
      hasError = true;
    } else {
      clearFieldError(null, termsError);
    }

    if (hasError) {
      e.preventDefault();
      if (clientErrorAlert) {
        clientErrorAlert.textContent = "Please correct the highlighted errors below.";
        clientErrorAlert.style.display = "block";
      }
      if (card) {
        card.classList.remove("shake");
        void card.offsetWidth;
        card.classList.add("shake");
      }
      if (firstErrorField) {
        firstErrorField.focus();
      }
    } else {
      // Form is valid and submitting
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Creating account...";
        submitBtn.style.opacity = "0.75";
      }
    }
  });
}

