import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import Layout from "./components/Layout";
import { PageLoader } from "./components/ui";
import { afterLogin, homeFor, useAuth } from "./lib/auth";
import type { Role } from "./lib/types";
import AuthPage from "./pages/AuthPage";
import DeskPage from "./pages/DeskPage";
import DisplayPage from "./pages/DisplayPage";
import DoctorsPage from "./pages/DoctorsPage";
import HomePage from "./pages/HomePage";
import MyTicketsPage from "./pages/MyTicketsPage";
import NotFoundPage from "./pages/NotFoundPage";
import ReportsPage from "./pages/ReportsPage";
import RoomPage from "./pages/RoomPage";
import TicketPage from "./pages/TicketPage";

/** Signed-in users with one of `roles`; guests sign in first and come back here. */
function Require({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user, loading, signedOut } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader />;
  if (!user && signedOut) return <Navigate to="/" replace />;
  if (!user) return <Navigate to="/masuk" replace state={{ from: location.pathname + location.search }} />;
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user.role)} replace />;
  return children;
}

/** Sign-in pages: once signed in, continue to where the user was going. */
function GuestOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader />;
  if (user) return <Navigate to={afterLogin(user, (location.state as { from?: string } | null)?.from)} replace />;
  return children;
}

/** The public home is the booking page; staff land on their own workspace. */
function Home() {
  const { user, loading } = useAuth();
  if (loading) return <PageLoader />;
  if (user && user.role !== "patient") return <Navigate to={homeFor(user.role)} replace />;
  return <HomePage />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/masuk" element={<GuestOnly><AuthPage mode="login" /></GuestOnly>} />
      <Route path="/daftar" element={<GuestOnly><AuthPage mode="register" /></GuestOnly>} />
      {/* The waiting-room screen runs full screen on a TV, without the app's header. */}
      <Route path="/layar" element={<DisplayPage />} />
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="antrean" element={<Require roles={["patient"]}><MyTicketsPage /></Require>} />
        <Route path="antrean/:id" element={<Require roles={["patient", "receptionist", "doctor"]}><TicketPage /></Require>} />
        <Route path="ruang" element={<Require roles={["doctor"]}><RoomPage /></Require>} />
        <Route path="petugas" element={<Require roles={["receptionist"]}><DeskPage /></Require>} />
        <Route path="petugas/dokter" element={<Require roles={["receptionist"]}><DoctorsPage /></Require>} />
        <Route path="petugas/laporan" element={<Require roles={["receptionist"]}><ReportsPage /></Require>} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
