import { useEffect } from 'react'

// Khoá cuộn trang nền khi có khung bật lên, để vuốt trong khung không kéo trang phía sau
export function useScrollLock() {
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [])
}
