/**
 * @file Component that gives a hint to the user about the usage of the
 * application.
 */

import React from 'react';

import Box, { type BoxProps } from '@mui/material/Box';
import Typography from '@mui/material/Typography';

const style = {
  display: 'flex',
  alignItems: 'center',
  color: 'text.secondary',
  fontSize: 'fontSize',
  justifyContent: 'center',
  textAlign: 'center',
  width: '100%',
  height: '100%',
  userSelect: 'none',
} as const;

export type BackgroundHintProps = {
  button?: React.ReactNode;
  header?: string;
  icon?: React.ReactElement<{ style?: React.CSSProperties }>;
  iconColor?: string;
  text?: string;
} & BoxProps;

/**
 * Component that gives a hint to the user about the usage of the
 * application.
 *
 * The hint is presented as text in large print placed in the middle of
 * the area dedicated to the component.
 *
 * @return  the rendered component
 */
const BackgroundHint = ({
  button,
  header,
  icon,
  iconColor,
  sx,
  text,
  ...rest
}: BackgroundHintProps) => {
  const iconStyle: React.CSSProperties | undefined = icon
    ? {
        fontSize: 48,
      }
    : undefined;

  if (iconStyle && iconColor) {
    iconStyle.color = iconColor;
  }

  return (
    <Box sx={{ ...style, ...sx }} {...rest}>
      <div>
        {icon && (
          <Box sx={{ pb: 2 }}>
            {/* The icon is provided by the caller; we only add a style to it */}
            {/* eslint-disable-next-line @eslint-react/no-clone-element */}
            {React.cloneElement(icon, { style: iconStyle })}
          </Box>
        )}
        {header && (
          <Typography variant='h6' sx={{ mb: 2 }}>
            {header}
          </Typography>
        )}
        <div>{text}</div>
        {button && <Box sx={{ pt: 2 }}>{button}</Box>}
      </div>
    </Box>
  );
};

export default BackgroundHint;
