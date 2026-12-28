// Точка входа фронтенда: какие адреса какой странице соответствуют (маршруты)
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { AuthProvider, Protected, EcgOnly } from "./auth";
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
import { Agent } from "./pages/Agent";
import { Playground } from "./pages/Playground";
import { Rules, Forbidden, NotFound } from "./pages/Misc";
import { Studies } from "./pages/Studies";
import { StudyNew } from "./pages/StudyNew";
import { StudyPage } from "./pages/StudyPage";
import { Patients, PatientNew, PatientPage } from "./pages/Patients";
import { Dashboard, Audit, Devices } from "./pages/Department";
import { Pay } from "./pages/Pay";
import { ForgotPassword, ResetPassword } from "./pages/Password";
import { Integrations } from "./pages/Integrations";
import { ConfigProvider } from "./config";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <ConfigProvider>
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
              <Route path="appointments/:id/pay" element={<Protected roles={["patient"]}><Pay /></Protected>} />
              <Route path="forgot-password" element={<ForgotPassword />} />
              <Route path="reset-password" element={<ResetPassword />} />
              <Route path="integrations" element={<Protected roles={["admin"]}><Integrations /></Protected>} />
              <Route path="profile" element={<Protected><Profile /></Protected>} />
              <Route path="admin" element={<Protected roles={["admin"]}><Admin /></Protected>} />
              <Route path="assistant" element={<Protected><Assistant /></Protected>} />
              <Route path="assistant/agent" element={<Protected><Agent /></Protected>} />
              <Route path="playground" element={<Playground />} />
              {/* Крыло сердечных недугов */}
              <Route path="studies" element={<Protected><EcgOnly><Studies /></EcgOnly></Protected>} />
              <Route path="studies/new" element={<Protected roles={["nurse", "admin"]}><StudyNew /></Protected>} />
              <Route path="studies/:id" element={<Protected><EcgOnly><StudyPage /></EcgOnly></Protected>} />
              <Route path="patients" element={<Protected><EcgOnly staffOnly><Patients /></EcgOnly></Protected>} />
              <Route path="patients/new" element={<Protected roles={["nurse", "admin"]}><PatientNew /></Protected>} />
              <Route path="patients/:id" element={<Protected><EcgOnly staffOnly><PatientPage /></EcgOnly></Protected>} />
              <Route path="dashboard" element={<Protected roles={["head", "admin"]}><Dashboard /></Protected>} />
              <Route path="audit" element={<Protected roles={["head", "admin"]}><Audit /></Protected>} />
              <Route path="devices" element={<Protected roles={["admin"]}><Devices /></Protected>} />
              <Route path="rules" element={<Rules />} />
              <Route path="forbidden" element={<Forbidden />} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </AuthProvider>
        </ConfigProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
