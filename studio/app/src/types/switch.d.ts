// The HTML `switch` attribute on a checkbox (Safari 17.4+ draws and announces it as a switch; others ignore it). The
// app's switches keep role="switch" and their own look (appearance: none, app.css), which Safari keeps too (checked
// with WebKit screenshots): the attribute adds the native behaviour (haptics on an iPhone) only.
import 'react';

declare module 'react' {
  interface InputHTMLAttributes<T> {
    switch?: '';
  }
}
