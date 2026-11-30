
const pwInput = document.getElementById("id_password");
const togglePw = document.getElementById("togglePw");

if (togglePw && pwInput) {
  togglePw.addEventListener("click", () => {
    const isPassword = pwInput.type === "password";
    pwInput.type = isPassword ? "text" : "password";
    togglePw.setAttribute("aria-pressed", isPassword);
    togglePw.setAttribute("aria-label", isPassword ? "Hide password" : "Show password");
  });
}

const form = document.getElementById("loginForm") || document.querySelector(".auth-card form");
const card = document.querySelector(".auth-card");
const usernameInput = document.getElementById("id_username");
const usernameError = document.getElementById("usernameError");
const pwError = document.getElementById("passwordError");
const clientErrorAlert = document.getElementById("clientErrorAlert");
const loginSubmitBtn = document.getElementById("loginSubmitBtn");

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

if (pwInput) {
  pwInput.addEventListener("input", () => {
    clearFieldError(pwInput, pwError);
    if (clientErrorAlert) clientErrorAlert.style.display = "none";
  });
}

if (form) {
  form.addEventListener("submit", (e) => {
    let hasError = false;
    let firstErrorField = null;

    if (!usernameInput || !usernameInput.value.trim()) {
      setFieldError(usernameInput, usernameError, "Please enter your username or email.");
      hasError = true;
      if (!firstErrorField) firstErrorField = usernameInput;
    } else {
      clearFieldError(usernameInput, usernameError);
    }

    if (!pwInput || !pwInput.value) {
      setFieldError(pwInput, pwError, "Please enter your password.");
      hasError = true;
      if (!firstErrorField) firstErrorField = pwInput;
    } else {
      clearFieldError(pwInput, pwError);
    }

    if (hasError) {
      e.preventDefault();
      if (clientErrorAlert) {
        clientErrorAlert.textContent = "Please fill in all required fields.";
        clientErrorAlert.style.display = "block";
      }
      if (card) {
        card.classList.remove("shake");
        void card.offsetWidth;
        card.classList.add("shake");
      }
      if (firstErrorField) firstErrorField.focus();
    } else {
      if (loginSubmitBtn) {
        loginSubmitBtn.disabled = true;
        loginSubmitBtn.textContent = "Logging in...";
        loginSubmitBtn.style.opacity = "0.75";
      }
    }
  });
}

