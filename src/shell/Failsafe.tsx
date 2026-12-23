import { Component, type ReactNode } from 'react';

/** A panel that breaks says so in its own space and gets another chance; the rest carries on. */
export class Failsafe extends Component<{ name: string; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  private timer: ReturnType<typeof setTimeout> | undefined;
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(err: unknown) {
    console.error(`${this.props.name} failed`, err);
    this.timer = setTimeout(() => this.setState({ broken: false }), 60_000);
  }
  componentWillUnmount() { clearTimeout(this.timer); }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="waiting"><p>{this.props.name} ran into a problem.{' '}
        <button type="button" className="link" onClick={() => this.setState({ broken: false })}>Try again</button></p>
      </div>
    );
  }
}
