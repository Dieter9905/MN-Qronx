import { Link } from 'react-router-dom'
import { Compass } from '@phosphor-icons/react'
import WorldLogo from '../components/WorldLogo'
import { RoomButton } from '../components/common/RoomUI'

export default function NotFoundPage() {
  return (
    <div className="room-world flex min-h-dvh flex-col items-center justify-center bg-room-paper px-4 text-center">
      <WorldLogo size={40} />
      <div className="mt-10 flex h-20 w-20 items-center justify-center rounded-3xl bg-room-oat/60 ring-1 ring-room-acorn/25 dark:ring-room-acorn/45">
        <Compass size={40} weight="duotone" className="text-room-acorn" />
      </div>
      <h1 className="mt-6 font-display text-6xl font-extrabold tracking-tight text-room-ink">404</h1>
      <p className="mt-2 text-lg font-semibold text-room-ink/75">Trang bạn tìm không tồn tại</p>
      <p className="mt-1 max-w-md text-sm text-room-ink/65">
        Có thể liên kết đã sai hoặc trang đã bị di chuyển. Hãy quay về trang chủ để tiếp tục.
      </p>
      <div className="mt-8">
        <Link to="/">
          <RoomButton size="lg">Về trang chủ</RoomButton>
        </Link>
      </div>
    </div>
  )
}
