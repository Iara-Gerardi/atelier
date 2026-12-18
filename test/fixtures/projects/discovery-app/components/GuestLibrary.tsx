'use client'
import { useAuth } from '@/context/AuthContext'
export function GuestLibrary() { const { loading } = useAuth(); if (loading) return null; return <p>Library</p> }
