// ============================================================
// TASKFLOW - TODO DASHBOARD
// ============================================================
"use strict";

let tasks = [];
let currentFilter = "all";
let searchText = "";

const taskInput = document.getElementById("taskInput");
const priorityInput = document.getElementById("priorityInput");
const dueDateInput = document.getElementById("dueDateInput");
const addButton = document.getElementById("addButton");
const taskList = document.getElementById("taskList");
const emptyState = document.getElementById("emptyState");
const searchInput = document.getElementById("searchInput");
const totalTasks = document.getElementById("totalTasks");
const pendingTasks = document.getElementById("pendingTasks");
const completedTasks = document.getElementById("completedTasks");
const todayElement = document.getElementById("today");
const themeToggle = document.getElementById("themeToggle");
const logoutButton = document.getElementById("logoutButton");
const switchAccountButton = document.getElementById("switchAccountButton");
const deleteAccountButton = document.getElementById("deleteAccountButton");
const accountEmail = document.getElementById("accountEmail");
const accountAvatar = document.getElementById("accountAvatar");
const trashCount = document.getElementById("trashCount");
const messageElement = document.getElementById("message");

const filterButtons = document.querySelectorAll(
    ".filter-btn, .menu-item[data-filter]"
);

document.addEventListener("DOMContentLoaded", async () => {
    showToday();
    setupTheme();
    setupEventListeners();
    await loadSession();
});

function setupTheme() {
    setTheme(localStorage.getItem("theme") || "light");
}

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

function toggleTheme() {
    setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
}

function showMessage(message, type = "success") {
    if (!messageElement) return;
    messageElement.textContent = message;
    messageElement.style.color = type === "error" ? "#bd5057" : "#287b58";
}

async function loadSession() {
    try {
        const response = await taskflowApi.getSession();

        if (!response || !response.user) {
            window.location.replace("index.html");
            return;
        }

        const email = response.user.email || "Account";
        if (accountEmail) accountEmail.textContent = email;
        if (accountAvatar) accountAvatar.textContent = email.charAt(0).toUpperCase();

        await loadTasks();
    } catch (error) {
        console.error("Session error:", error);
        alert(error.message || "Unable to connect to TaskFlow. Make sure server.py is running.");
    }
}

async function loadTasks() {
    try {
        const response = await taskflowApi.getTasks();
        tasks = Array.isArray(response.tasks) ? response.tasks : [];
        renderTasks();
    } catch (error) {
        console.error("Load tasks error:", error);
        if (error.status === 401) {
            window.location.replace("index.html");
            return;
        }
        alert(error.message || "Unable to load your tasks.");
    }
}

async function persistTask(task) {
    try {
        await taskflowApi.saveTask(task);
        return true;
    } catch (error) {
        console.error("Save task error:", error);
        if (error.status === 401) {
            window.location.replace("index.html");
            return false;
        }
        showMessage(error.message || "Unable to save the task.", "error");
        return false;
    }
}

async function addTask() {
    const title = taskInput.value.trim();

    if (!title) {
        showMessage("Please enter a task name.", "error");
        taskInput.focus();
        return;
    }

    const task = {
        id: crypto.randomUUID(),
        title,
        completed: false,
        important: false,
        priority: priorityInput.value || "Medium",
        dueDate: dueDateInput.value || "",
        deleted: false,
        deletedAt: "",
        createdAt: Date.now()
    };

    addButton.disabled = true;
    try {
        const saved = await persistTask(task);
        if (!saved) return;

        tasks.push(task);
        taskInput.value = "";
        dueDateInput.value = "";
        priorityInput.value = "Medium";
        showMessage("Task added successfully.");
        renderTasks();
        taskInput.focus();
    } finally {
        addButton.disabled = false;
    }
}

async function updateTask(updatedTask) {
    const index = tasks.findIndex(item => item.id === updatedTask.id);
    if (index === -1) return;

    const saved = await persistTask(updatedTask);
    if (!saved) return;

    tasks[index] = updatedTask;
    renderTasks();
}

async function toggleCompleted(id) {
    const task = tasks.find(item => item.id === id);
    if (!task) return;
    await updateTask({ ...task, completed: !task.completed });
}

async function toggleImportant(id) {
    const task = tasks.find(item => item.id === id);
    if (!task) return;
    await updateTask({ ...task, important: !task.important });
}

async function deleteTask(id) {
    const task = tasks.find(item => item.id === id);
    if (!task) return;
    await updateTask({
        ...task,
        deleted: true,
        deletedAt: new Date().toISOString()
    });
}

async function restoreTask(id) {
    const task = tasks.find(item => item.id === id);
    if (!task) return;
    await updateTask({ ...task, deleted: false, deletedAt: "" });
}

async function permanentlyDeleteTask(id) {
    if (!confirm("Delete this task permanently? This cannot be undone.")) return;

    try {
        await taskflowApi.deleteTask(id);
        tasks = tasks.filter(task => task.id !== id);
        renderTasks();
        showMessage("Task permanently deleted.");
    } catch (error) {
        console.error("Permanent delete error:", error);
        alert(error.message || "Unable to permanently delete the task.");
        if (error.status === 401) window.location.replace("index.html");
    }
}

function setFilter(filter) {
    currentFilter = filter;
    filterButtons.forEach(button => {
        const selected = button.dataset.filter === filter;
        button.classList.toggle("active", selected);
        if (button.classList.contains("menu-item")) {
            button.setAttribute("aria-current", selected ? "page" : "false");
        }
    });
    renderTasks();
}

function handleSearch(event) {
    searchText = event.target.value.trim().toLowerCase();
    renderTasks();
}

function getVisibleTasks() {
    let visible = [...tasks];

    if (currentFilter === "trash") {
        visible = visible.filter(task => task.deleted);
    } else {
        visible = visible.filter(task => !task.deleted);

        if (currentFilter === "completed") {
            visible = visible.filter(task => task.completed);
        } else if (currentFilter === "active") {
            visible = visible.filter(task => !task.completed);
        } else if (currentFilter === "important") {
            visible = visible.filter(task => task.important);
        }
    }

    if (searchText) {
        visible = visible.filter(task =>
            task.title.toLowerCase().includes(searchText)
        );
    }

    return visible;
}

function renderTasks() {
    if (!taskList) return;

    taskList.replaceChildren();
    const visibleTasks = getVisibleTasks();

    if (emptyState) {
        emptyState.hidden = visibleTasks.length !== 0;
        if (visibleTasks.length === 0) {
            const messages = {
                trash: "Your trash is empty.",
                completed: "No completed tasks yet.",
                active: "No pending tasks. Great work!",
                important: "No important tasks yet.",
                all: "No tasks yet. Add your first task above."
            };
            emptyState.textContent = searchText
                ? "No tasks match your search."
                : messages[currentFilter] || messages.all;
        }
    }

    visibleTasks.forEach(task => taskList.appendChild(createTaskElement(task)));
    updateStatistics();
}

function createTaskElement(task) {
    const li = document.createElement("li");
    li.dataset.id = task.id;

    if (task.completed) li.classList.add("completed");
    if (task.important) li.classList.add("important");
    if (task.deleted) li.classList.add("trashed");

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = Boolean(task.completed);
    checkbox.className = "task-checkbox";
    checkbox.disabled = Boolean(task.deleted);
    checkbox.setAttribute("aria-label", "Mark task complete");
    checkbox.addEventListener("change", () => toggleCompleted(task.id));

    const title = document.createElement("span");
    title.className = "task-title";
    title.textContent = task.title;

    const meta = document.createElement("small");
    meta.className = "task-meta";
    const parts = [];
    if (task.priority) parts.push("Priority: " + task.priority);
    if (task.dueDate) parts.push("Due: " + formatDate(task.dueDate));
    meta.textContent = parts.join(" • ");

    const importantButton = document.createElement("button");
    importantButton.type = "button";
    importantButton.className = "task-important important-button";
    importantButton.textContent = task.important ? "★" : "☆";
    importantButton.title = task.important ? "Remove from important" : "Mark as important";
    importantButton.setAttribute("aria-label", importantButton.title);
    importantButton.disabled = Boolean(task.deleted);
    importantButton.addEventListener("click", () => toggleImportant(task.id));

    const actionButton = document.createElement("button");
    actionButton.type = "button";
    actionButton.className = "task-delete delete-button";
    actionButton.textContent = task.deleted ? "Restore" : "Move to trash";
    actionButton.addEventListener("click", () => {
        if (task.deleted) restoreTask(task.id);
        else deleteTask(task.id);
    });

    li.append(checkbox, title, meta, importantButton, actionButton);

    if (task.deleted) {
        const permanentButton = document.createElement("button");
        permanentButton.type = "button";
        permanentButton.className = "task-permanent-delete delete-button";
        permanentButton.textContent = "Delete permanently";
        permanentButton.addEventListener("click", () => permanentlyDeleteTask(task.id));
        li.appendChild(permanentButton);

        if (task.deletedAt) {
            const deletedDate = document.createElement("small");
            deletedDate.className = "trash-date";
            deletedDate.textContent = "Moved to trash: " + formatDate(task.deletedAt.slice(0, 10));
            li.appendChild(deletedDate);
        }
    }

    return li;
}

function updateStatistics() {
    const activeTasks = tasks.filter(task => !task.deleted);
    const completed = activeTasks.filter(task => task.completed);
    const pending = activeTasks.filter(task => !task.completed);

    if (totalTasks) totalTasks.textContent = activeTasks.length;
    if (pendingTasks) pendingTasks.textContent = pending.length;
    if (completedTasks) completedTasks.textContent = completed.length;
    if (trashCount) trashCount.textContent = tasks.filter(task => task.deleted).length;
}

function showToday() {
    if (!todayElement) return;
    todayElement.textContent = new Date().toLocaleDateString("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric"
    });
}

function formatDate(dateString) {
    if (!dateString) return "";
    const date = new Date(dateString + "T00:00:00");
    if (Number.isNaN(date.getTime())) return dateString;
    return date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric"
    });
}

function setupEventListeners() {
    if (addButton) addButton.addEventListener("click", addTask);

    if (taskInput) {
        taskInput.addEventListener("keydown", event => {
            if (event.key === "Enter") {
                event.preventDefault();
                addTask();
            }
        });
    }

    if (searchInput) searchInput.addEventListener("input", handleSearch);

    filterButtons.forEach(button => {
        button.addEventListener("click", () => setFilter(button.dataset.filter));
    });

    if (themeToggle) themeToggle.addEventListener("click", toggleTheme);
    if (logoutButton) logoutButton.addEventListener("click", logout);
    if (switchAccountButton) switchAccountButton.addEventListener("click", switchAccount);
    if (deleteAccountButton) deleteAccountButton.addEventListener("click", deleteAccount);
}

async function logout() {
    try {
        await taskflowApi.logout();
    } catch (error) {
        console.error("Logout error:", error);
    }
    window.location.replace("index.html");
}

async function switchAccount() {
    const email = accountEmail ? accountEmail.textContent.trim() : "";
    if (email && email !== "Account") {
        localStorage.setItem("taskflow.switching", email);
    }
    await logout();
}

async function deleteAccount() {
    const confirmed = confirm(
        "Are you sure you want to delete your account? All your tasks will also be deleted."
    );
    if (!confirmed) return;

    try {
        await taskflowApi.deleteAccount();
        localStorage.removeItem("taskflow.switching");
        alert("Your account has been deleted.");
        window.location.replace("index.html");
    } catch (error) {
        console.error("Delete account error:", error);
        alert(error.message || "Unable to delete your account.");
        if (error.status === 401) window.location.replace("index.html");
    }
}
