import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        /** Primary surface is lime (#C8F53C); use token foreground for contrast (not inherited body text). */
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        /** Solid mode: dialog confirms only - the moment of consequence. */
        destructive:
          'bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20',
        /** Outline mode: inline/row-level destructive actions. Never solid outside a confirm dialog. */
        'destructive-outline':
          'border border-destructive/40 bg-transparent text-destructive hover:bg-destructive/10 focus-visible:ring-destructive/20',
        /** App shell is always dark; do not use light-mode gray-900 (invisible without `.dark` on html). */
        outline:
          'border border-border bg-transparent text-foreground shadow-xs hover:bg-white/10 hover:text-foreground',
        /** `outline` for the light vendor portal, whose cards are white: `outline` above is white text at
         *  rest AND on hover, so overriding only text-* still leaves the label invisible on hover.
         *  Disabled uses solid colors, not opacity, so the label stays readable. */
        'vendor-outline':
          'border border-vendor-border bg-vendor-surface text-vendor-foreground shadow-xs hover:bg-gray-100 hover:text-vendor-foreground focus-visible:border-vendor-foreground focus-visible:ring-vendor-foreground/30 disabled:opacity-100 disabled:bg-gray-100 disabled:text-vendor-muted-strong',
        secondary:
          'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'text-foreground hover:bg-white/10 hover:text-foreground',
        link: 'text-accent underline-offset-4 hover:underline hover:text-accent',
      },
      size: {
        default: 'h-9 px-4 py-2 has-[>svg]:px-3',
        sm: 'h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5',
        lg: 'h-10 rounded-md px-6 has-[>svg]:px-4',
        icon: 'size-9',
        'icon-sm': 'size-8',
        'icon-lg': 'size-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot : 'button'

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
}

export { Button, buttonVariants }
