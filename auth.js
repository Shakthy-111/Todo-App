"use strict";

const switchingEmail = localStorage.getItem("taskflow.switching");
if (switchingEmail) {
    localStorage.removeItem("taskflow.switching");
}

const authForm = document.getElementById("authForm");
const emailInput = document.getElementById("emailInput");
const passwordInput = document.getElementById("passwordInput");
const confirmPasswordInput = document.getElementById("confirmPasswordInput");
const confirmField = document.getElementById("confirmField");
const authSubmit = document.getElementById("authSubmit");
const authMessage = document.getElementById("authMessage");
const authHeading = document.getElementById("authHeading");
const authDescription = document.getElementById("authDescription");
const themeToggle = document.getElementById("themeToggle");
const modeTabs = document.querySelectorAll(".auth-tab");

let currentMode = "login";

function setTheme(theme) {
    const selectedTheme = theme === "dark" ? "dark" : "light";
    const isDark = selectedTheme === "dark";
    const label = isDark ? "Switch to light mode" : "Switch to dark mode";

    document.documentElement.dataset.theme = selectedTheme;
    localStorage.setItem("theme", selectedTheme);

    if (themeToggle) {
        themeToggle.setAttribute("aria-label", label);
        themeToggle.setAttribute("title", label);
        themeToggle.setAttribute("aria-pressed", String(isDark));
        const icon = themeToggle.querySelector("span");
        if (icon) icon.textContent = isDark ? "☀" : "☾";
    }
}

function showMessage(message, type = "error") {
    authMessage.textContent = message;
    authMessage.className = "auth-message " + type;
    authMessage.hidden = false;
}

function setMode(mode) {
    currentMode = mode === "signup" ? "signup" : "login";
    const isSignup = currentMode === "signup";

    modeTabs.forEach(tab => {
        const selected = tab.dataset.mode === currentMode;
        tab.classList.toggle("active", selected);
        tab.setAttribute("aria-selected", String(selected));
    });

    authHeading.textContent = isSignup ? "Create your account" : "Welcome back";
    authDescription.textContent = isSignup
        ? "Set up your workspace with an email and password."
        : "Sign in to pick up where you left off.";

    confirmField.hidden = !isSignup;
    confirmPasswordInput.required = isSignup;
    passwordInput.autocomplete = isSignup ? "new-password" : "current-password";
    authSubmit.textContent = isSignup ? "Create account" : "Sign in";
    authMessage.hidden = true;

    const rememberedEmail = emailInput.value;
    authForm.reset();
    if (rememberedEmail) emailInput.value = rememberedEmail;
}

setTheme(localStorage.getItem("theme") || "light");

if (switchingEmail) emailInput.value = switchingEmail;

window.taskflowApi.getSession().then(result => {
    if (result.user && !switchingEmail) {
        window.location.replace("todo.html");
    }
}).catch(error => {
    showMessage(error.message);
});

themeToggle.addEventListener("click", () => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

modeTabs.forEach(tab => {
    tab.addEventListener("click", () => setMode(tab.dataset.mode));
});

authForm.addEventListener("submit", async event => {
    event.preventDefault();
    authMessage.hidden = true;

    if (!authForm.reportValidity()) return;

    const email = emailInput.value.trim().toLowerCase();
    const password = passwordInput.value;

    if (currentMode === "signup" && password !== confirmPasswordInput.value) {
        showMessage("Your passwords do not match.");
        return;
    }

    authSubmit.disabled = true;

    try {
        await window.taskflowApi.request("/api/" + currentMode, {
            method: "POST",
            body: { email, password }
        });

        localStorage.removeItem("taskflow.switching");
        window.location.replace("todo.html");
    } catch (error) {
        showMessage(error.message);
    } finally {
        authSubmit.disabled = false;
    }
});
