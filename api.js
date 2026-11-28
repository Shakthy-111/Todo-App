"use strict";

window.taskflowApi = Object.freeze({
    async request(path, options = {}) {
        const headers = new Headers(options.headers || {});
        if (options.body !== undefined) {
            headers.set("Content-Type", "application/json");
        }

        let response;
        try {
            response = await fetch(path, {
                ...options,
                headers,
                credentials: "same-origin",
                body: options.body === undefined
                    ? undefined
                    : JSON.stringify(options.body)
            });
        } catch {
            throw new Error(
                "The TaskFlow server is not reachable. Start server.py and try again."
            );
        }

        let payload;
        try {
            payload = await response.json();
        } catch {
            const error = new Error("The server returned an invalid response.");
            error.status = response.status;
            throw error;
        }

        if (!response.ok) {
            const error = new Error(
                payload.error || "The request could not be completed."
            );
            error.status = response.status;
            throw error;
        }

        return payload;
    },

    async getSession() {
        return this.request("/api/session");
    },

    async getTasks() {
        return this.request("/api/tasks");
    },

    async saveTask(task) {
        return this.request("/api/tasks", {
            method: "POST",
            body: task
        });
    },

    async deleteTask(id) {
        return this.request("/api/tasks/" + encodeURIComponent(id), {
            method: "DELETE"
        });
    },

    async logout() {
        return this.request("/api/logout", { method: "POST" });
    },

    async deleteAccount() {
        return this.request("/api/account", { method: "DELETE" });
    }
});
