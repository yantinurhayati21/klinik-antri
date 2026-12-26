import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@fontsource-variable/inter";
import "./index.css";
import { AuthProvider } from "./lib/auth";
import { ApiError } from "./lib/api";
import App from "./App";
import { WakeBanner } from "./components/WakeBanner";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Live data: SignalR events invalidate it, so a short stale time is enough.
      staleTime: 5_000,
      refetchOnWindowFocus: true,
      // Don't retry 4xx errors (not found, forbidden): they won't fix themselves.
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <App />
          <WakeBanner path="/healthz" waking="Menyalakan server demo… hosting gratis tidur saat sepi, biasanya sekitar 1 menit." ready="Server siap." />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
