import { useEffect } from 'react'
import { Routes, Route, useNavigate } from 'react-router-dom'
import { warmUpServer } from './services/apiClient'
import usePointerEffects from './hooks/usePointerEffects'
import { useAuth } from './context/AuthContext'
import { registerOAuthDeepLinkListener } from './lib/nativeAuth'
import { registerNativeReminderSync } from './lib/nativeReminders'
import { AlarmProvider } from './context/AlarmContext'
import { ThemeProvider } from './context/ThemeContext'
import { LanguageProvider } from './context/LanguageContext'
import { WorkspaceProvider } from './context/WorkspaceContext'
import { ProtectedRoute, AdminRoute, GuestOnlyRoute } from './components/ProtectedRoute'
import AlarmOverlay from './components/AlarmOverlay'
import UpdateNotification from './components/UpdateNotification'
import ExtensionPromoBar from './components/ExtensionPromoBar'
import AppShell from './components/layout/AppShell'
import LandingPage from './pages/guest/LandingPage'
import LoginPage from './pages/guest/LoginPage'
import RegisterPage from './pages/guest/RegisterPage'
import ForgotPasswordPage from './pages/guest/ForgotPasswordPage'
import ResetPasswordPage from './pages/guest/ResetPasswordPage'
import PricingPage from './pages/guest/PricingPage'
import OAuthCallbackPage from './pages/guest/OAuthCallbackPage'
import DashboardPage from './pages/user/DashboardPage'
import BillingPage from './pages/user/BillingPage'
import AiAssistantPage from './pages/user/AiAssistantPage'
import RewardsPage from './pages/user/RewardsPage'
import ReportsPage from './pages/user/ReportsPage'
import PlannerPage from './pages/user/PlannerPage'
import AssignedPage from './pages/user/AssignedPage'
import FamilyPage from './pages/user/FamilyPage'
import TeamPage from './pages/user/TeamPage'
import BoardPage from './pages/user/BoardPage'
import TaskListPage from './pages/user/TaskListPage'
import TaskDetailPage from './pages/user/TaskDetailPage'
import TaskFormPage from './pages/user/TaskFormPage'
import CalendarPage from './pages/user/CalendarPage'
import CategoriesPage from './pages/user/CategoriesPage'
import NotificationHistoryPage from './pages/user/NotificationHistoryPage'
import SettingsPage from './pages/user/SettingsPage'
import ProfilePage from './pages/user/ProfilePage'
import ChangePasswordPage from './pages/user/ChangePasswordPage'
import AdminShell from './components/layout/AdminShell'
import AdminDashboardPage from './pages/admin/AdminDashboardPage'
import AdminUsersPage from './pages/admin/AdminUsersPage'
import AdminSupportPage from './pages/admin/AdminSupportPage'
import AdminOrdersPage from './pages/admin/AdminOrdersPage'
import SupportPage from './pages/user/SupportPage'
import NotFoundPage from './pages/NotFoundPage'

export default function App() {
  const navigate = useNavigate()
  const { refresh } = useAuth()

  // Đánh thức backend ngay khi mở app (Render free ngủ sau 15 phút không dùng)
  useEffect(() => {
    warmUpServer()
  }, [])

  // Đường về cho đăng nhập Google trong app Android — xem src/lib/nativeAuth.js.
  // Không làm gì trên web/desktop.
  useEffect(() => {
    registerOAuthDeepLinkListener({ navigate, refresh })
  }, [navigate, refresh])

  // Lên lịch báo nhắc native trước (AlarmManager) — tự chạy lại mỗi khi app
  // quay lại foreground. Xem src/lib/nativeReminders.js.
  useEffect(() => {
    registerNativeReminderSync()
  }, [])

  // Đèn rọi / quầng sáng chạy theo con trỏ cho toàn app (1 listener duy nhất)
  usePointerEffects()

  return (
    <ThemeProvider>
    <LanguageProvider>
    <AlarmProvider>
      <Routes>
        {/* Guest */}
        <Route path="/" element={<LandingPage />} />
        <Route
          path="/login"
          element={
            <GuestOnlyRoute>
              <LoginPage />
            </GuestOnlyRoute>
          }
        />
        <Route
          path="/register"
          element={
            <GuestOnlyRoute>
              <RegisterPage />
            </GuestOnlyRoute>
          }
        />
        <Route
          path="/forgot-password"
          element={
            <GuestOnlyRoute>
              <ForgotPasswordPage />
            </GuestOnlyRoute>
          }
        />
        <Route
          path="/reset-password"
          element={
            <GuestOnlyRoute>
              <ResetPasswordPage />
            </GuestOnlyRoute>
          }
        />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/oauth-callback" element={<OAuthCallbackPage />} />

        {/* User */}
        <Route
          path="/app"
          element={
            <ProtectedRoute>
              <WorkspaceProvider>
                <AppShell />
              </WorkspaceProvider>
            </ProtectedRoute>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="tasks" element={<TaskListPage />} />
          <Route path="tasks/new" element={<TaskFormPage />} />
          <Route path="tasks/:id" element={<TaskDetailPage />} />
          <Route path="tasks/:id/edit" element={<TaskFormPage />} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route path="categories" element={<CategoriesPage />} />
          <Route path="notifications" element={<NotificationHistoryPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="billing" element={<BillingPage />} />
          <Route path="ai" element={<AiAssistantPage />} />
          <Route path="rewards" element={<RewardsPage />} />
          <Route path="reports" element={<ReportsPage />} />
          <Route path="planner" element={<PlannerPage />} />
          <Route path="assigned" element={<AssignedPage />} />
          <Route path="team" element={<TeamPage />} />
          <Route path="board" element={<BoardPage />} />
          <Route path="family" element={<FamilyPage />} />
          <Route path="support" element={<SupportPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="change-password" element={<ChangePasswordPage />} />
        </Route>

        {/* Admin */}
        <Route
          path="/admin"
          element={
            <AdminRoute>
              <AdminShell />
            </AdminRoute>
          }
        >
          <Route index element={<AdminDashboardPage />} />
          <Route path="users" element={<AdminUsersPage />} />
          <Route path="support" element={<AdminSupportPage />} />
          <Route path="orders" element={<AdminOrdersPage />} />
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Routes>

      {/* Overlay báo thức toàn màn hình – độc lập với route (SCR-U-07) */}
      <AlarmOverlay />
      
      {/* Thông báo bản cập nhật mới */}
      <UpdateNotification />

      {/* Gợi ý cài tiện ích Chrome cho user đã đăng nhập */}
      <ExtensionPromoBar />
    </AlarmProvider>
    </LanguageProvider>
    </ThemeProvider>
  )
}
