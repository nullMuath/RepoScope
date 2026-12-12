import { Component } from 'react';

/** Shows a way out instead of a blank page if something on the screen crashes. */
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidUpdate(prev) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page narrow nf" role="alert">
        <h1 className="page-title">That<br /><span className="out">broke.</span></h1>
        <p className="lead">Something on this page crashed. Reloading usually fixes it.</p>
        <button type="button" className="btn main" onClick={() => window.location.reload()}>Reload the page</button>
      </div>
    );
  }
}
