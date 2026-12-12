"use client"

import Link from "next/link"

const C = {
  maroon:"#7B1113",
  gold:"#C8A84B",
  goldText:"#4A2C00",
}

interface ProfilePillProps {
  name:string
  initials:string
  section:string
  avatarUrl?: string | null
}

export default function ProfilePill({
  name,
  initials,
  section,
  avatarUrl
}:ProfilePillProps){

  return (
    <Link
      href="/student/profile"
      style={{
        display:"flex",
        alignItems:"center",
        gap:10,
        background:C.maroon,
        borderRadius:40,
        padding:"7px 18px 7px 8px",
        textDecoration:"none"
      }}
    >
      <div
        style={{
          width:36,
          height:36,
          borderRadius:"50%",
          background:C.gold,
          display:"flex",
          alignItems:"center",
          justifyContent:"center",
          fontSize:11,
          fontWeight:700,
          color:C.goldText,
          overflow:"hidden"
        }}
      >
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt=""
            referrerPolicy="no-referrer"
            style={{ width:36, height:36, borderRadius:"50%", objectFit:"cover", display:"block" }}
          />
        ) : (
          initials
        )}
      </div>

      <div>
        <div
          style={{
            color:"#fff",
            fontSize:13,
            fontWeight:700
          }}
        >
          {name}
        </div>

        <div
          style={{
            color:"rgba(255,255,255,.7)",
            fontSize:11
          }}
        >
          NSTP - {section}
        </div>
      </div>
    </Link>
  )
}