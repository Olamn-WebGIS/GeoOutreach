"use client";

import { useState } from "react";

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function login(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (!response.ok) {
      const result = await response.json();
      setError(result.error || "Login failed.");
      return;
    }
    window.location.href = "/";
  }

  return (
    <main className="login-page">
      <form className="login-card" onSubmit={login}>
        <p className="eyebrow">GeoOutreach</p>
        <h1>Sign in</h1>
        <label>Username<input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" /></label>
        <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" /></label>
        {error && <div className="login-error">{error}</div>}
        <button className="primary-button" type="submit">Sign in</button>
      </form>
    </main>
  );
}
