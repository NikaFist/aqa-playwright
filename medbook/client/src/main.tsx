// Точка входа фронтенда: какие адреса какой странице соответствуют (маршруты)
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { AuthProvider, Protected } from "./auth";
import { ToastProvider } from "./components/Toast";
import { Layout } from "./components/Layout";
import { Login } from "./pages/Login";
import { Register } from "./pages/Register";
import { Home } from "./pages/Home";
import { Doctors } from "./pages/Doctors";
import { DoctorPage } from "./pages/DoctorPage";
import { Book } from "./pages/Book";
import { Appointments } from "./pages/Appointments";
import { Profile } from "./pages/Profile";
import { Admin } from "./pages/Admin";
import { Assistant } from "./pages/Assistant";
import { Playground } from "./pages/Playground";
import { Rules, Forbidden, NotFound } from "./pages/Misc";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Home />} />
              <Route path="login" element={<Login />} />
              <Route path="register" element={<Register />} />
              <Route path="doctors" element={<Doctors />} />
              <Route path="doctors/:id" element={<DoctorPage />} />
              <Route path="book/:id" element={<Protected roles={["patient"]}><Book /></Protected>} />
              <Route path="appointments" element={<Protected><Appointments /></Protected>} />
              <Route path="profile" element={<Protected><Profile /></Protected>} />
              <Route path="admin" element={<Protected roles={["admin"]}><Admin /></Protected>} />
              <Route path="assistant" element={<Protected><Assistant /></Protected>} />
              <Route path="playground" element={<Playground />} />
              <Route path="rules" element={<Rules />} />
              <Route path="forbidden" element={<Forbidden />} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
